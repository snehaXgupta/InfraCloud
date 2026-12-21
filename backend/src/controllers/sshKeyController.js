const crypto = require('crypto');
const mongoose = require('mongoose');
const SshKey = require('../models/SshKey');
const Client = require('../models/Client');
const Server = require('../models/Server');
const { seal } = require('../services/secretBox');
const { allowedClientIds, canAccessServer } = require('../middleware/scope');
const { logAudit } = require('../services/auditService');

const directClientScope = (user) => ({ clientId: { $in: user?.assignedClients || [] } });
const isDirectClientMember = (user, clientId) =>
  clientId != null && allowedClientIds(user).includes(String(clientId));

const fingerprintOf = (keyText) =>
  `SHA256:${crypto.createHash('sha256').update(String(keyText || '').trim()).digest('base64').replace(/=+$/, '')}`;

const detectAlgorithm = (privateKey = '', publicKey = '') => {
  const src = `${privateKey}\n${publicKey}`.toLowerCase();
  if (src.includes('ssh-ed25519') || src.includes('ed25519')) return 'ed25519';
  if (src.includes('ecdsa')) return 'ecdsa';
  if (src.includes('rsa')) return 'rsa';
  return 'openssh';
};

// @desc    List SSH keys within caller's direct workspace scope only (hidden from SuperAdmin/Platform Admin)
// @route   GET /api/ssh-keys
// @access  Private
const listSshKeys = async (req, res, next) => {
  try {
    const scope = directClientScope(req.user);
    const keys = await SshKey.find(scope)
      .populate('clientId', 'name')
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 });

    const servers = await Server.find(scope).select('name sshConfig.sshKeyId').lean();
    const data = keys.map((k) => {
      const obj = k.toJSON();
      obj.linkedServers = servers
        .filter((s) => String(s.sshConfig?.sshKeyId) === String(k._id))
        .map((s) => ({ _id: s._id, name: s.name }));
      return obj;
    });

    res.json({ success: true, count: data.length, data });
  } catch (err) {
    next(err);
  }
};

// @desc    Import an existing SSH private key or generate a new Ed25519 key pair
// @route   POST /api/ssh-keys
// @access  Private (Platform Admin, DevOps, Project Admin, Client Admin)
const createSshKey = async (req, res, next) => {
  try {
    let { clientId } = req.body;
    const {
      name,
      username = 'root',
      port = 22,
      privateKey,
      publicKey = '',
      passphrase = '',
      generate = false,
    } = req.body;

    if (!clientId) {
      const accessible = await Client.find({ _id: { $in: req.user.assignedClients || [] } }).limit(1);
      if (accessible.length === 0) {
        return res.status(403).json({
          success: false,
          error: 'SSH keys belong privately to a Client workspace. Assign a workspace or log in as a Client Admin.',
        });
      }
      clientId = accessible[0]._id;
    } else if (!isDirectClientMember(req.user, clientId)) {
      return res.status(403).json({
        success: false,
        error: 'Client SSH keys are private to that workspace and cannot be accessed or created by SuperAdmin.',
      });
    }

    const cleanName = String(name || '').trim();
    if (!cleanName) {
      return res.status(400).json({ success: false, error: 'SSH key name is required' });
    }

    let finalPrivateKey = String(privateKey || '').trim();
    let finalPublicKey = String(publicKey || '').trim();

    if (generate) {
      const pair = crypto.generateKeyPairSync('ed25519', {
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      finalPrivateKey = pair.privateKey;
      finalPublicKey = pair.publicKey;
    }

    if (!finalPrivateKey || !finalPrivateKey.includes('PRIVATE KEY')) {
      return res.status(400).json({
        success: false,
        error: 'Provide a valid PEM/OpenSSH private key (-----BEGIN ... PRIVATE KEY-----) or enable generate',
      });
    }

    const existing = await SshKey.findOne({ clientId, name: cleanName });
    if (existing) {
      return res.status(409).json({ success: false, error: `SSH key '${cleanName}' already exists for this client` });
    }

    const keyDoc = await SshKey.create({
      clientId,
      name: cleanName,
      username: String(username || 'root').trim(),
      port: Math.min(65535, Math.max(1, Number(port) || 22)),
      algorithm: detectAlgorithm(finalPrivateKey, finalPublicKey),
      fingerprint: fingerprintOf(finalPublicKey || finalPrivateKey),
      publicKey: finalPublicKey,
      credentials: seal(JSON.stringify({ privateKey: finalPrivateKey, passphrase: String(passphrase || '') })),
      createdBy: req.user._id,
    });

    await keyDoc.populate('clientId', 'name');

    await logAudit({
      req,
      clientId,
      action: 'SSH_KEY_CREATED',
      resourceType: 'System',
      resourceId: keyDoc._id,
      resourceName: keyDoc.name,
      details: { algorithm: keyDoc.algorithm, fingerprint: keyDoc.fingerprint, generated: Boolean(generate) },
    });

    res.status(201).json({ success: true, data: keyDoc.toJSON() });
  } catch (err) {
    next(err);
  }
};

// @desc    Attach (or detach) an SSH key to a server
// @route   POST /api/ssh-keys/:id/attach  { serverId, username?, port? }
// @access  Private (scoped)
const attachSshKeyToServer = async (req, res, next) => {
  try {
    const keyDoc = await SshKey.findById(req.params.id);
    if (!keyDoc) return res.status(404).json({ success: false, error: 'SSH key not found' });

    const { serverId, username, port } = req.body;
    if (!mongoose.isValidObjectId(serverId)) {
      return res.status(400).json({ success: false, error: 'Valid serverId is required' });
    }

    const server = await Server.findById(serverId);
    if (!server || !canAccessServer(req.user, server)) {
      return res.status(404).json({ success: false, error: 'Server not found' });
    }

    if (String(server.clientId) !== String(keyDoc.clientId)) {
      return res.status(400).json({ success: false, error: 'Server and SSH key must belong to the same Client' });
    }

    server.sshConfig = {
      sshKeyId: keyDoc._id,
      username: String(username || keyDoc.username || 'root').trim(),
      port: Math.min(65535, Math.max(1, Number(port || keyDoc.port) || 22)),
    };
    await server.save();

    await logAudit({
      req,
      clientId: server.clientId,
      action: 'SERVER_SSH_KEY_ATTACHED',
      resourceType: 'Server',
      resourceId: server._id,
      resourceName: server.name,
      details: { sshKeyId: keyDoc._id, sshKeyName: keyDoc.name, username: server.sshConfig.username, port: server.sshConfig.port },
    });

    res.json({ success: true, data: { serverId: server._id, sshConfig: server.sshConfig } });
  } catch (err) {
    next(err);
  }
};

// @desc    Delete an SSH key and unlink it from servers
// @route   DELETE /api/ssh-keys/:id
// @access  Private (scoped)
const deleteSshKey = async (req, res, next) => {
  try {
    const keyDoc = await SshKey.findById(req.params.id);
    if (!keyDoc) return res.status(404).json({ success: false, error: 'SSH key not found' });

    await Server.updateMany({ 'sshConfig.sshKeyId': keyDoc._id }, { $unset: { 'sshConfig.sshKeyId': 1 } });
    const clientId = keyDoc.clientId;
    const name = keyDoc.name;
    await keyDoc.deleteOne();

    await logAudit({
      req,
      clientId,
      action: 'SSH_KEY_DELETED',
      resourceType: 'System',
      resourceId: req.params.id,
      resourceName: name,
    });

    res.json({ success: true, message: `SSH key '${name}' deleted` });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  listSshKeys,
  createSshKey,
  attachSshKeyToServer,
  deleteSshKey,
};

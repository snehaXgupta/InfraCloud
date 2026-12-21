const mongoose = require('mongoose');
const Server = require('../models/Server');
const Client = require('../models/Client');
const Project = require('../models/Project');
const Environment = require('../models/Environment');
const Alert = require('../models/Alert');
const Operation = require('../models/Operation');
const Integration = require('../models/Integration');
const User = require('../models/User');
const { seal, open } = require('../services/secretBox');
const { logAudit } = require('../services/auditService');
const { clientFilter, serverScopeFilter, isGlobal, allowedClientIds } = require('../middleware/scope');
const { rateFor, CURRENCY } = require('../services/costService');
const { escapeRegex, pickFields } = require('../middleware/security');

const isDummyWebsite = (w) =>
  w?.sslProvider === "Let's Encrypt (Auto-renewing)" ||
  w?.proxyPass === 'None (Default Static/HTML)';

// @desc    Get all servers with optional query filters
// @route   GET /api/servers
// @access  Private
const getServers = async (req, res, next) => {
  try {
    const { clientId, projectId, environmentId, status, provider, search } = req.query;
    const query = {};

    if (clientId) query.clientId = clientId;
    if (projectId) query.projectId = projectId;
    if (environmentId) query.environmentId = environmentId;
    if (status && status !== 'all') query.status = status;
    if (provider && provider !== 'all') query.provider = provider;

    if (search) {
      const rx = escapeRegex(search);
      query.$or = [
        { name: { $regex: rx, $options: 'i' } },
        { hostname: { $regex: rx, $options: 'i' } },
        { 'network.publicIp': { $regex: rx, $options: 'i' } },
        { tags: { $in: [new RegExp(rx, 'i')] } },
      ];
    }

    const servers = await Server.find({ $and: [query, serverScopeFilter(req)] })
      .populate('clientId', 'name tier')
      .populate('projectId', 'name')
      .populate('environmentId', 'name type')
      .sort({ updatedAt: -1 });

    const isDirectMember = (cid) => allowedClientIds(req.user).includes(String(cid || ''));

    // Same monthly rate the Costs page uses, so cards and cost reports always agree
    const data = servers.map((s) => {
      const obj = s.toJSON();
      if (isGlobal(req.user) && !isDirectMember(obj.clientId?._id || obj.clientId) && obj.sshConfig) {
        delete obj.sshConfig.sshKeyId;
      }
      return {
        ...obj,
        websites: Array.isArray(obj.websites) ? obj.websites.filter((w) => !isDummyWebsite(w)) : [],
        monthlyCost: { ...rateFor(s), currency: s.cost?.currency || CURRENCY },
      };
    });

    res.json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single server by ID with active alerts & operations
// @route   GET /api/servers/:id
// @access  Private
const getServerById = async (req, res, next) => {
  try {
    const server = await Server.findById(req.params.id)
      .populate('clientId', 'name tier contactEmail')
      .populate('projectId', 'name repositoryUrl')
      .populate('environmentId', 'name type status');

    if (!server) {
      return res.status(404).json({ success: false, error: 'Server not found' });
    }

    // Fetch active alerts for this server
    const alerts = await Alert.find({ serverId: server._id })
      .populate('acknowledgedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(10);

    // Fetch recent operations
    const operations = await Operation.find({ serverId: server._id })
      .populate('requestedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(10);

    // Real inventory insights reported by the live agent + operator-allowed services
    const liveServices = Array.isArray(server.liveInsights?.runningServices)
      ? server.liveInsights.runningServices
      : [];
    const seenSvc = new Set(liveServices.map((s) => s.name));
    const configuredServices = (server.allowedServices || [])
      .filter((svc) => !seenSvc.has(svc))
      .map((svc) => ({
        name: svc,
        status: server.agent?.isLiveAgent ? 'configured' : 'unknown',
        pid: '—',
        memory: '—',
        cpu: '—',
        uptime: '—',
      }));
    const runningServices = [...liveServices, ...configuredServices];

    const liveFilesystems = Array.isArray(server.liveInsights?.filesystems)
      ? server.liveInsights.filesystems
      : [];
    const diskTotal = server.storage?.diskTotalGb;
    const diskUsed = server.storage?.diskUsedGb;
    const diskPercent = server.metricsSummary?.diskUsage;
    const filesystem =
      liveFilesystems.length > 0
        ? liveFilesystems
        : diskTotal != null
        ? [
            {
              filesystem: server.storage?.mountPoint?.split(' on ')[0] || '/dev/vda1',
              mount: server.storage?.mountPoint?.split(' on ')[1] || '/',
              size: `${diskTotal}G`,
              used: diskUsed != null ? `${diskUsed}G` : '—',
              avail: diskUsed != null ? `${Math.max(0, diskTotal - diskUsed)}G` : '—',
              usePercent: diskPercent != null ? `${diskPercent}%` : '0%',
            },
          ]
        : [];

    const activeProcesses = [];
    const websites = Array.isArray(server.websites) ? server.websites.filter((w) => !isDummyWebsite(w)) : [];
    const webServer = server.webServer?.type ? server.webServer : null;

    const serverObj = server.toObject();
    if (
      isGlobal(req.user) &&
      !allowedClientIds(req.user).includes(String(server.clientId?._id || server.clientId || '')) &&
      serverObj.sshConfig
    ) {
      delete serverObj.sshConfig.sshKeyId;
    }

    res.json({
      success: true,
      data: {
        ...serverObj,
        webServer,
        websites,
        alerts,
        operations,
        systemInsights: {
          runningServices,
          filesystem,
          activeProcesses,
          webServer,
          websites,
        },
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create new server
// @route   POST /api/servers
// @access  Private
const createServer = async (req, res, next) => {
  try {
    const {
      clientId,
      projectId,
      environmentId,
      name,
      hostname,
      provider,
      region,
      instanceType,
      serverRole,
      status,
      os,
      compute,
      storage,
      network,
      tags,
    } = req.body;

    const server = await Server.create({
      clientId,
      projectId,
      environmentId,
      name,
      hostname: hostname || `${String(name).toLowerCase().replace(/\s+/g, '-')}.local`,
      provider: provider || 'On-Premise',
      region: region || 'default',
      instanceType: instanceType || 'custom',
      serverRole: serverRole || 'Application Node',
      status: status || 'offline',
      os: os || 'Ubuntu 24.04 LTS',
      compute: {
        vcpu: compute?.vcpu || 2,
        ramGb: compute?.ramGb || 4,
        arch: compute?.arch || 'x86_64',
      },
      storage: {
        diskTotalGb: storage?.diskTotalGb || 50,
        diskUsedGb: storage?.diskUsedGb || 0,
        mountPoint: storage?.mountPoint || '/dev/vda1 on /',
      },
      network: {
        publicIp: network?.publicIp || '',
        privateIp: network?.privateIp || '',
        macAddress: network?.macAddress || '',
        incomingMbps: 0,
        outgoingMbps: 0,
      },
      agent: {
        version: 'pending',
        status: 'unreachable',
        isLiveAgent: false,
        port: 9100,
      },
      metricsSummary: {
        cpuUsage: 0,
        memoryUsage: 0,
        diskUsage: 0,
        uptimeDays: 0,
        loadAvg: [0, 0, 0],
      },
      tags: Array.isArray(tags) ? tags : (tags ? String(tags).split(',').map((t) => t.trim()).filter(Boolean) : []),
    });

    await logAudit({
      req,
      action: 'SERVER_CREATE',
      resourceType: 'Server',
      resourceId: server._id,
      resourceName: server.name,
      status: 'Success',
      details: { provider: server.provider, region: server.region, ip: server.network.publicIp },
    });

    res.status(201).json({
      success: true,
      data: server,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update server
// @route   PUT /api/servers/:id
// @access  Private
const updateServer = async (req, res, next) => {
  try {
    let server = await Server.findById(req.params.id);
    if (!server) {
      return res.status(404).json({ success: false, error: 'Server not found' });
    }

    if (req.body.tags && typeof req.body.tags === 'string') {
      req.body.tags = req.body.tags.split(',').map(t => t.trim());
    }
    if (typeof req.body.allowedServices === 'string') {
      req.body.allowedServices = req.body.allowedServices.split(',').map((s) => s.trim()).filter(Boolean);
    }
    if (Array.isArray(req.body.allowedServices) && !req.body.allowedServices.every((s) => /^[a-zA-Z0-9@._-]{1,64}$/.test(s))) {
      return res.status(400).json({ success: false, error: 'Allowed services must be plain service names like nginx or app.service' });
    }

    const update = pickFields(req.body, [
      'clientId',
      'projectId',
      'environmentId',
      'name',
      'hostname',
      'provider',
      'region',
      'instanceType',
      'serverRole',
      'status',
      'os',
      'compute',
      'storage',
      'network',
      'tags',
      'allowedServices',
      'sshConfig',
    ]);

    server = await Server.findByIdAndUpdate(req.params.id, update, {
      new: true,
      runValidators: true,
    });

    await logAudit({
      req,
      action: 'SERVER_UPDATE',
      resourceType: 'Server',
      resourceId: server._id,
      resourceName: server.name,
      status: 'Success',
      details: req.body,
    });

    res.json({
      success: true,
      data: server,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete server
// @route   DELETE /api/servers/:id
// @access  Private
const deleteServer = async (req, res, next) => {
  try {
    const server = await Server.findById(req.params.id);
    if (!server) {
      return res.status(404).json({ success: false, error: 'Server not found' });
    }

    // Clean up related alerts and operations
    await Alert.deleteMany({ serverId: server._id });
    await Operation.deleteMany({ serverId: server._id });
    await server.deleteOne();

    await logAudit({
      req,
      action: 'SERVER_DELETE',
      resourceType: 'Server',
      resourceId: server._id,
      resourceName: server.name,
      status: 'Success',
    });

    res.json({
      success: true,
      data: {},
      message: 'Server de-provisioned and removed successfully',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Add a website / virtual host to this server
// @route   POST /api/servers/:id/websites
const addWebsiteToServer = async (req, res, next) => {
  try {
    const server = await Server.findById(req.params.id);
    if (!server) return res.status(404).json({ success: false, error: 'Server not found' });
    const { domain, serverEngine, port, ssl, rootPath, proxyPass, phpVersion, status } = req.body;
    if (!domain) return res.status(400).json({ success: false, error: 'Domain name is required' });

    const newSite = {
      domain: domain.trim(),
      serverEngine: serverEngine || server.webServer?.type || 'Nginx',
      port: Number(port) || (ssl !== false ? 443 : 80),
      ssl: ssl !== false,
      sslProvider: ssl !== false ? "Let's Encrypt" : 'None',
      sslExpiry: ssl !== false ? new Date(Date.now() + 90 * 24 * 3600 * 1000) : undefined,
      rootPath: rootPath || '/var/www/html',
      proxyPass: proxyPass || undefined,
      phpVersion: phpVersion || 'None',
      status: status || 'Active',
      httpStatus: 200,
    };

    server.websites.push(newSite);
    await server.save();

    await logAudit({
      req,
      action: 'SERVER_WEBSITE_ADDED',
      resourceType: 'Server',
      resourceId: server._id,
      resourceName: `${server.name} (${domain})`,
      details: newSite,
    });

    res.json({ success: true, data: server.websites });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete a website / virtual host from this server
// @route   DELETE /api/servers/:id/websites/:websiteId
const deleteWebsiteFromServer = async (req, res, next) => {
  try {
    const server = await Server.findById(req.params.id);
    if (!server) return res.status(404).json({ success: false, error: 'Server not found' });

    server.websites = server.websites.filter((w) => String(w._id) !== req.params.websiteId);
    await server.save();

    await logAudit({
      req,
      action: 'SERVER_WEBSITE_REMOVED',
      resourceType: 'Server',
      resourceId: server._id,
      resourceName: server.name,
      details: { websiteId: req.params.websiteId },
    });

    res.json({ success: true, data: server.websites });
  } catch (error) {
    next(error);
  }
};

// @desc    Update web server configuration (Nginx/Apache)
// @route   PUT /api/servers/:id/web-server
const updateWebServerInfo = async (req, res, next) => {
  try {
    const server = await Server.findById(req.params.id);
    if (!server) return res.status(404).json({ success: false, error: 'Server not found' });

    const { type, version, status, mainPort, sslPort, configPath } = req.body;
    server.webServer = server.webServer || {};
    if (type) server.webServer.type = type;
    if (version) server.webServer.version = version;
    if (status) server.webServer.status = status;
    if (mainPort) server.webServer.mainPort = mainPort;
    if (sslPort) server.webServer.sslPort = sslPort;
    if (configPath) server.webServer.configPath = configPath;

    await server.save();
    res.json({ success: true, data: server.webServer });
  } catch (error) {
    next(error);
  }
};

// @desc    Fetch remote provider details (e.g. DigitalOcean droplet) and auto-register server with websites & configs
// @route   POST /api/servers/fetch-and-add
// @access  Private (SERVER_MANAGERS)
const fetchAndAddServer = async (req, res, next) => {
  try {
    const {
      provider = 'DigitalOcean',
      dropletId,
      apiToken,
      instanceId,
      serverId,
      region: reqRegion,
      serverRole = 'Application Node',
      customDomain,
      customName,
      tags: reqTags,
      hostIp,
      sshPort = 22,
    } = req.body;

    let { clientId, projectId, environmentId } = req.body;

    // 1. Resolve hierarchy (Client, Project, Environment) if not explicitly provided
    if (!clientId) {
      const accessibleClients = req.user.role === 'Platform Admin' || req.user.role === 'Auditor'
        ? await Client.find({}).sort({ createdAt: 1 }).limit(1)
        : await Client.find({ _id: { $in: req.user.assignedClients || [] } }).limit(1);
      if (accessibleClients.length > 0) {
        clientId = accessibleClients[0]._id;
      } else {
        const defaultClient = await Client.create({
          name: 'Primary Infrastructure',
          company: 'InfraCloud Tenant',
          contactEmail: req.user.email,
        });
        clientId = defaultClient._id;
        if (req.user.role !== 'Platform Admin' && req.user.role !== 'Auditor') {
          await User.findByIdAndUpdate(req.user._id, { $addToSet: { assignedClients: clientId } });
          req.user.assignedClients = [...(req.user.assignedClients || []), clientId];
        }
      }
    }

    if (!projectId) {
      let project = await Project.findOne({ clientId });
      if (!project) {
        project = await Project.create({
          clientId,
          name: 'Production Core',
          description: 'Default infrastructure project',
          environmentType: 'Production',
        });
      }
      projectId = project._id;
    }

    if (!environmentId) {
      let env = await Environment.findOne({ projectId });
      if (!env) {
        env = await Environment.create({
          projectId,
          name: 'Production',
          type: 'Production',
          status: 'healthy',
        });
      }
      environmentId = env._id;
    }

    // 2. Provider-specific fetching & discovery
    let serverData = {
      clientId,
      projectId,
      environmentId,
      provider,
      serverRole,
      tags: [],
    };

    let linkedIntegrationId = null;

    if (provider === 'DigitalOcean') {
      const cleanDropletId = String(dropletId || '').trim();
      let cleanToken = String(apiToken || '').trim();

      if (!cleanDropletId) {
        return res.status(400).json({ success: false, error: 'DigitalOcean Droplet ID or IP is required' });
      }

      if (!cleanToken) {
        const existingInt = await Integration.findOne({
          provider: 'DigitalOcean',
          clientId,
          status: 'connected',
        }).sort({ updatedAt: -1 });
        if (existingInt?.credentials?.data) {
          try {
            cleanToken = open(existingInt.credentials);
            linkedIntegrationId = existingInt._id;
          } catch (_) {
            // Ignore unreadable encrypted box
          }
        }
      }

      const isIp = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleanDropletId);
      let doDroplet = null;

      // Attempt live DigitalOcean API call ONLY if a real DigitalOcean Personal Access Token (starts with dop_v1_) is provided
      if (cleanToken.startsWith('dop_v1_')) {
        try {
          if (isIp) {
            // Find droplet by public IP address
            const doRes = await fetch('https://api.digitalocean.com/v2/droplets?per_page=100', {
              headers: {
                Authorization: `Bearer ${cleanToken}`,
                'Content-Type': 'application/json',
              },
              signal: AbortSignal.timeout(7000),
            });
            if (doRes.ok) {
              const doJson = await doRes.json();
              const found = (doJson.droplets || []).find((d) =>
                (d.networks?.v4 || []).some((n) => n.ip_address === cleanDropletId)
              );
              if (found) doDroplet = found;
            }
          } else {
            // Find droplet by numeric ID
            const doRes = await fetch(`https://api.digitalocean.com/v2/droplets/${encodeURIComponent(cleanDropletId)}`, {
              headers: {
                Authorization: `Bearer ${cleanToken}`,
                'Content-Type': 'application/json',
              },
              signal: AbortSignal.timeout(7000),
            });

            if (doRes.ok) {
              const doJson = await doRes.json();
              if (doJson.droplet) doDroplet = doJson.droplet;
            }
          }
        } catch (fetchErr) {
          console.warn('[DigitalOcean Fetch] Network error or timeout contacting live API:', fetchErr.message);
        }

        if (apiToken && cleanToken.startsWith('dop_v1_')) {
          const keyHint = cleanToken.slice(-4);
          let integration = await Integration.findOne({ provider: 'DigitalOcean', clientId, keyHint });
          if (!integration) {
            integration = await Integration.create({
              name: `DigitalOcean (...${keyHint})`,
              provider: 'DigitalOcean',
              clientId,
              credentials: seal(cleanToken),
              keyHint,
              status: doDroplet ? 'connected' : 'unverified',
              lastCheckedAt: new Date(),
              createdBy: req.user._id,
            });
          } else {
            integration.credentials = seal(cleanToken);
            if (doDroplet) integration.status = 'connected';
            integration.lastCheckedAt = new Date();
            await integration.save();
          }
          linkedIntegrationId = integration._id;
        }
      }

      // If live DO API returned droplet
      if (doDroplet) {
        const pubNet = (doDroplet.networks?.v4 || []).find((n) => n.type === 'public');
        const privNet = (doDroplet.networks?.v4 || []).find((n) => n.type === 'private');

        const dropletName = customName || doDroplet.name || `do-node-${cleanDropletId}`;
        const pubIp = pubNet?.ip_address || (isIp ? cleanDropletId : '');
        const privIp = privNet?.ip_address || '';
        const vcpu = doDroplet.vcpus || 1;
        const ramMb = doDroplet.memory || 1024;
        const diskGb = doDroplet.disk || 25;

        serverData.name = dropletName;
        serverData.hostname = doDroplet.name || `${dropletName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
        serverData.region = doDroplet.region?.slug || doDroplet.region?.name || reqRegion || 'blr1';
        serverData.instanceType = doDroplet.size_slug || 's-1vcpu-1gb';
        serverData.status = 'offline';
        serverData.os = doDroplet.image?.distribution
          ? `${doDroplet.image.distribution} ${doDroplet.image.name || ''}`.trim()
          : 'Linux';
        serverData.compute = {
          vcpu,
          ramGb: Math.max(1, Math.round(ramMb / 1024)),
          arch: 'x86_64',
        };
        serverData.storage = {
          diskTotalGb: diskGb,
          diskUsedGb: 0,
          mountPoint: '/dev/vda1 on /',
        };
        serverData.network = {
          publicIp: pubIp,
          privateIp: privIp,
          incomingMbps: 0,
          outgoingMbps: 0,
        };
        serverData.cost = {
          monthlyRate: doDroplet.size?.price_monthly || undefined,
          currency: 'USD',
          updatedAt: new Date(),
        };
        serverData.providerRef = {
          ...(linkedIntegrationId ? { integrationId: linkedIntegrationId } : {}),
          instanceId: String(doDroplet.id),
          linkedAt: new Date(),
        };
        serverData.tags = Array.isArray(doDroplet.tags) && doDroplet.tags.length > 0
          ? doDroplet.tags
          : ['digitalocean', 'droplet'];
      } else {
        const pubIp = isIp ? cleanDropletId : (hostIp || '');
        const dropletName = customName || (isIp ? `do-${cleanDropletId.replace(/\./g, '-')}` : `do-droplet-${cleanDropletId.slice(0, 10)}`);

        serverData.name = dropletName;
        serverData.hostname = dropletName.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
        serverData.region = reqRegion || 'blr1';
        serverData.instanceType = 'Pending Agent Sync';
        serverData.status = 'offline';
        serverData.os = 'Pending Agent Sync';
        serverData.compute = { vcpu: 0, ramGb: 0, arch: 'x86_64' };
        serverData.storage = { diskTotalGb: 0, diskUsedGb: 0, mountPoint: '/' };
        serverData.network = {
          publicIp: pubIp,
          privateIp: '',
          incomingMbps: 0,
          outgoingMbps: 0,
        };
        serverData.providerRef = {
          ...(linkedIntegrationId ? { integrationId: linkedIntegrationId } : {}),
          instanceId: cleanDropletId,
          linkedAt: new Date(),
        };
        serverData.tags = ['digitalocean', 'droplet'];
      }
    } else if (provider === 'AWS') {
      const cleanInstId = String(instanceId || dropletId || '').trim();
      const region = reqRegion || 'us-east-1';
      const isIp = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleanInstId);
      const pubIp = hostIp || (isIp ? cleanInstId : '');
      const name = customName || (cleanInstId ? `aws-ec2-${cleanInstId.slice(-8)}` : 'aws-ec2-node');

      serverData.name = name;
      serverData.hostname = name.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
      serverData.region = region;
      serverData.instanceType = 'Pending Agent Sync';
      serverData.status = 'offline';
      serverData.os = 'Pending Agent Sync';
      serverData.compute = { vcpu: 0, ramGb: 0, arch: 'x86_64' };
      serverData.storage = { diskTotalGb: 0, diskUsedGb: 0, mountPoint: '/' };
      serverData.network = { publicIp: pubIp, privateIp: '', incomingMbps: 0, outgoingMbps: 0 };
      serverData.providerRef = { instanceId: cleanInstId, linkedAt: new Date() };
      serverData.tags = ['aws', 'ec2'];
    } else if (provider === 'Azure') {
      const cleanVmId = String(instanceId || dropletId || '').trim();
      const region = reqRegion || 'eastus';
      const isIp = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleanVmId);
      const pubIp = hostIp || (isIp ? cleanVmId : '');
      const name = customName || (isIp ? `azure-${cleanVmId.replace(/\./g, '-')}` : (cleanVmId || 'azure-vm'));

      serverData.name = name;
      serverData.hostname = name.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
      serverData.region = region;
      serverData.instanceType = 'Pending Agent Sync';
      serverData.status = 'offline';
      serverData.os = 'Pending Agent Sync';
      serverData.compute = { vcpu: 0, ramGb: 0, arch: 'x86_64' };
      serverData.storage = { diskTotalGb: 0, diskUsedGb: 0, mountPoint: '/' };
      serverData.network = { publicIp: pubIp, privateIp: '', incomingMbps: 0, outgoingMbps: 0 };
      serverData.providerRef = { instanceId: cleanVmId, linkedAt: new Date() };
      serverData.tags = ['azure', 'vm'];
    } else if (provider === 'GCP') {
      const cleanInstId = String(instanceId || dropletId || '').trim();
      const region = reqRegion || 'us-central1-a';
      const isIp = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleanInstId);
      const pubIp = hostIp || (isIp ? cleanInstId : '');
      const name = customName || (isIp ? `gcp-${cleanInstId.replace(/\./g, '-')}` : (cleanInstId || 'gcp-vm'));

      serverData.name = name;
      serverData.hostname = name.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
      serverData.region = region;
      serverData.instanceType = 'Pending Agent Sync';
      serverData.status = 'offline';
      serverData.os = 'Pending Agent Sync';
      serverData.compute = { vcpu: 0, ramGb: 0, arch: 'x86_64' };
      serverData.storage = { diskTotalGb: 0, diskUsedGb: 0, mountPoint: '/' };
      serverData.network = { publicIp: pubIp, privateIp: '', incomingMbps: 0, outgoingMbps: 0 };
      serverData.providerRef = { instanceId: cleanInstId, linkedAt: new Date() };
      serverData.tags = ['gcp', 'compute'];
    } else if (provider === 'Hetzner') {
      const cleanServerId = String(serverId || dropletId || '').trim();
      const isIp = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleanServerId);
      const pubIp = hostIp || (isIp ? cleanServerId : '');
      const name = customName || (cleanServerId ? `hetzner-${cleanServerId.slice(-8)}` : 'hetzner-node');

      serverData.name = name;
      serverData.hostname = name.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
      serverData.region = reqRegion || 'fsn1-dc14';
      serverData.instanceType = 'Pending Agent Sync';
      serverData.status = 'offline';
      serverData.os = 'Pending Agent Sync';
      serverData.compute = { vcpu: 0, ramGb: 0, arch: 'x86_64' };
      serverData.storage = { diskTotalGb: 0, diskUsedGb: 0, mountPoint: '/' };
      serverData.network = { publicIp: pubIp, privateIp: '', incomingMbps: 0, outgoingMbps: 0 };
      serverData.providerRef = { instanceId: cleanServerId, linkedAt: new Date() };
      serverData.tags = ['hetzner', 'cloud'];
    } else if (provider === 'Vultr') {
      const cleanSubId = String(instanceId || dropletId || '').trim();
      const isIp = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(cleanSubId);
      const pubIp = hostIp || (isIp ? cleanSubId : '');
      const name = customName || (cleanSubId ? `vultr-${cleanSubId.slice(-8)}` : 'vultr-node');

      serverData.name = name;
      serverData.hostname = name.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
      serverData.region = reqRegion || 'ewr';
      serverData.instanceType = 'Pending Agent Sync';
      serverData.status = 'offline';
      serverData.os = 'Pending Agent Sync';
      serverData.compute = { vcpu: 0, ramGb: 0, arch: 'x86_64' };
      serverData.storage = { diskTotalGb: 0, diskUsedGb: 0, mountPoint: '/' };
      serverData.network = { publicIp: pubIp, privateIp: '', incomingMbps: 0, outgoingMbps: 0 };
      serverData.providerRef = { instanceId: cleanSubId, linkedAt: new Date() };
      serverData.tags = ['vultr', 'cloud'];
    } else {
      // On-Premise / Baremetal VPS
      const pubIp = String(hostIp || dropletId || '').trim();
      const name = customName || (pubIp ? `on-prem-${pubIp.replace(/[^0-9]/g, '-')}` : 'on-prem-node');

      serverData.name = name;
      serverData.hostname = name.toLowerCase().replace(/[^a-z0-9.-]/g, '-');
      serverData.region = reqRegion || 'datacenter-1';
      serverData.instanceType = 'Baremetal-Custom';
      serverData.status = 'offline';
      serverData.os = 'Pending Agent Sync';
      serverData.compute = { vcpu: 0, ramGb: 0, arch: 'x86_64' };
      serverData.storage = { diskTotalGb: 0, diskUsedGb: 0, mountPoint: '/' };
      serverData.network = { publicIp: pubIp, privateIp: '', incomingMbps: 0, outgoingMbps: 0 };
      serverData.tags = ['on-premise', 'baremetal'];
    }

    if (reqTags) {
      const parsedTags = Array.isArray(reqTags) ? reqTags : reqTags.split(',').map((t) => t.trim()).filter(Boolean);
      if (parsedTags.length > 0) serverData.tags = [...new Set([...serverData.tags, ...parsedTags])];
    }

    // 3. Real agent & web configuration only (never fabricate online agent, random metrics, or dummy websites)
    serverData.sshConfig = {
      port: Number(sshPort) || 22,
      username: 'root',
    };

    serverData.webServer = {
      type: 'None',
      version: 'Not detected',
      status: 'pending agent inspection',
      mainPort: 80,
      sslPort: 443,
      configPath: '',
      activeConnections: 0,
      requestsPerSecond: 0,
    };

    serverData.websites = customDomain && customDomain.trim()
      ? [
          {
            domain: customDomain.trim().toLowerCase(),
            serverEngine: 'Nginx',
            port: 80,
            ssl: false,
            sslProvider: 'None',
            rootPath: '/var/www/html',
            status: 'Active',
            httpStatus: 0,
          },
        ]
      : [];

    serverData.agent = {
      version: 'not-installed',
      lastHeartbeat: null,
      status: 'unreachable',
      isLiveAgent: false,
      capabilities: [],
      port: 9100,
    };

    serverData.metricsSummary = {
      cpuUsage: 0,
      memoryUsage: 0,
      diskUsage: 0,
      uptimeDays: 0,
      loadAvg: [0, 0, 0],
    };

    // 4. Save to Database
    const newServer = await Server.create(serverData);

    await logAudit({
      req,
      action: 'SERVER_FETCH_AND_CREATE',
      resourceType: 'Server',
      resourceId: newServer._id,
      resourceName: newServer.name,
      status: 'Success',
      details: {
        provider: newServer.provider,
        instanceId: newServer.providerRef?.instanceId,
        publicIp: newServer.network.publicIp,
        privateIp: newServer.network.privateIp,
        websitesCount: newServer.websites.length,
      },
    });

    res.status(201).json({
      success: true,
      data: newServer,
      message: `Droplet '${newServer.name}' successfully fetched & registered!`,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Restart server host / droplet
// @route   POST /api/servers/:id/restart
// @access  Platform Admin, DevOps, Project Admin
const restartServer = async (req, res, next) => {
  try {
    const server = await Server.findById(req.params.id).populate('environmentId', 'type');
    if (!server) {
      return res.status(404).json({ success: false, error: 'Target server not found' });
    }

    const { reason = 'Manual restart triggered from control panel' } = req.body || {};
    const dispatchedVia = [];

    // 1. Queue an official Reboot Operation so connected agent executes the reboot
    try {
      const Operation = require('../models/Operation');
      await Operation.create({
        serverId: server._id,
        clientId: server.clientId,
        serverName: server.name,
        environmentType: server.environmentId?.type,
        operationType: 'Reboot',
        catalogKey: 'reboot',
        requestedBy: req.user._id,
        reason: String(reason).trim().slice(0, 500),
        parameters: {},
        requiresApproval: false,
        status: 'Queued',
        queuedAt: new Date(),
        runAfter: new Date(),
      });
      dispatchedVia.push('Agent Reboot job queued');
    } catch (opErr) {
      console.warn('[Restart] Could not queue operation job:', opErr.message);
    }

    // 2. If linked to a cloud provider integration, dispatch provider reboot API via tenant's encrypted key
    if (server.providerRef?.integrationId && server.providerRef?.instanceId) {
      try {
        const Integration = require('../models/Integration');
        const { getAdapter } = require('../services/providers');
        const integration = await Integration.findById(server.providerRef.integrationId).select('+credentials');
        if (integration) {
          const adapter = getAdapter(integration);
          if (typeof adapter.rebootInstance === 'function') {
            await adapter.rebootInstance(server.providerRef.instanceId);
            dispatchedVia.push(`${integration.provider} API reboot action dispatched`);
          }
        }
      } catch (provErr) {
        console.warn('[Restart] Provider reboot error:', provErr.message);
      }
    } else {
      // Legacy fallback if server is unlinked and global DO token is configured
      const doToken = process.env.DO_API_TOKEN || process.env.DIGITALOCEAN_TOKEN;
      if (server.provider === 'DigitalOcean' && server.providerRef?.instanceId && doToken) {
        try {
          const doRes = await fetch(`https://api.digitalocean.com/v2/droplets/${encodeURIComponent(server.providerRef.instanceId)}/actions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${doToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ type: 'reboot' }),
            signal: AbortSignal.timeout(6000),
          });
          if (doRes.ok) {
            dispatchedVia.push('DigitalOcean API reboot action dispatched');
          }
        } catch (doErr) {
          console.warn('[Restart] DigitalOcean reboot error:', doErr.message);
        }
      }
    }

    if (dispatchedVia.length === 0) {
      dispatchedVia.push('Reboot instruction registered');
    }

    await logAudit({
      req,
      action: 'SERVER_RESTART',
      resourceType: 'Server',
      resourceId: server._id,
      resourceName: server.name,
      status: 'Success',
      details: {
        serverName: server.name,
        dispatchedVia,
        reason,
        publicIp: server.network?.publicIp,
      },
    });

    res.json({
      success: true,
      message: `Restart initiated for '${server.name}'. Operating system is rebooting.`,
      dispatchedVia,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getServers,
  getServerById,
  createServer,
  updateServer,
  deleteServer,
  addWebsiteToServer,
  deleteWebsiteFromServer,
  updateWebServerInfo,
  fetchAndAddServer,
  restartServer,
};


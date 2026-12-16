const crypto = require('crypto');
const mongoose = require('mongoose');
const StorageBucket = require('../models/StorageBucket');
const Client = require('../models/Client');
const { seal, open } = require('../services/secretBox');
const s3Client = require('../services/s3Client');
const { clientFilter, isGlobal } = require('../middleware/scope');
const { logAudit } = require('../services/auditService');
const { JWT_SECRET } = require('../config/env');

const getS3Config = (bucket) => {
  if (!bucket?.endpoint || !bucket?.credentials?.data) return null;
  try {
    const creds = JSON.parse(open(bucket.credentials));
    if (!creds?.accessKey || !creds?.secretKey) return null;
    return {
      creds,
      endpoint: bucket.endpoint,
      region: bucket.region || 'us-east-1',
      bucket: bucket.name,
    };
  } catch {
    return null;
  }
};

const MAX_INLINE_BYTES = 256 * 1024; // 256 KB inline payload preview

const signBlobAccess = (bucketId, key, expires) =>
  crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${bucketId}|${key}|${expires}`)
    .digest('hex');

const serializeBucket = (bucket, { includeBlobs = false } = {}) => {
  const obj = typeof bucket.toJSON === 'function' ? bucket.toJSON() : { ...bucket };
  const blobs = Array.isArray(obj.blobs) ? obj.blobs : [];
  const totalObjects = blobs.length;
  const totalBytes = blobs.reduce((s, b) => s + (Number(b.sizeBytes) || 0), 0);
  if (!includeBlobs) {
    delete obj.blobs;
  }
  return {
    ...obj,
    totalObjects,
    totalBytes,
  };
};

// @desc    List Space buckets within caller's client scope
// @route   GET /api/spaces
// @access  Private
const listSpaces = async (req, res, next) => {
  try {
    const filter = { ...clientFilter(req) };
    if (req.query.clientId && mongoose.isValidObjectId(req.query.clientId)) {
      filter.$and = [clientFilter(req), { clientId: req.query.clientId }];
    }

    const buckets = await StorageBucket.find(filter)
      .populate('clientId', 'name tier')
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 });

    const data = buckets.map((b) => serializeBucket(b, { includeBlobs: false }));
    const summary = {
      totalBuckets: data.length,
      totalObjects: data.reduce((s, b) => s + b.totalObjects, 0),
      totalBytes: data.reduce((s, b) => s + b.totalBytes, 0),
      publicBuckets: data.filter((b) => b.visibility === 'public-read').length,
      privateBuckets: data.filter((b) => b.visibility !== 'public-read').length,
    };

    res.json({ success: true, count: data.length, summary, data });
  } catch (err) {
    next(err);
  }
};

// @desc    Create a Space bucket
// @route   POST /api/spaces
// @access  Private (Platform Admin, DevOps, Project Admin, Client Admin)
const createSpace = async (req, res, next) => {
  try {
    let { clientId } = req.body;
    const {
      name,
      provider = 'DigitalOcean Spaces',
      region = 'nyc3',
      endpoint = '',
      visibility = 'private',
      cdnEnabled = false,
      versioning = false,
      quotaGb = 250,
      accessKey,
      secretKey,
    } = req.body;

    if (!clientId) {
      const accessible = isGlobal(req.user)
        ? await Client.find({}).sort({ createdAt: 1 }).limit(1)
        : await Client.find({ _id: { $in: req.user.assignedClients || [] } }).limit(1);
      if (accessible.length === 0) {
        return res.status(400).json({ success: false, error: 'Create or assign a Client before creating a Space bucket' });
      }
      clientId = accessible[0]._id;
    }

    const cleanName = String(name || '').trim().toLowerCase();
    if (!cleanName) {
      return res.status(400).json({ success: false, error: 'Bucket name is required' });
    }

    const exists = await StorageBucket.findOne({ clientId, name: cleanName });
    if (exists) {
      return res.status(409).json({ success: false, error: `Bucket '${cleanName}' already exists for this client` });
    }

    let credentials;
    let accessKeyHint = '';
    if (accessKey && secretKey) {
      const ak = String(accessKey).trim();
      const sk = String(secretKey).trim();
      accessKeyHint = ak.length > 4 ? `••••${ak.slice(-4)}` : ak;
      credentials = seal(JSON.stringify({ accessKey: ak, secretKey: sk }));
    }

    const bucket = await StorageBucket.create({
      clientId,
      name: cleanName,
      provider,
      region: String(region).trim(),
      endpoint: String(endpoint).trim(),
      visibility: visibility === 'public-read' ? 'public-read' : 'private',
      cdnEnabled: Boolean(cdnEnabled),
      versioning: Boolean(versioning),
      quotaGb: Math.max(1, Number(quotaGb) || 250),
      accessKeyHint,
      credentials,
      blobs: [],
      createdBy: req.user._id,
    });

    await bucket.populate('clientId', 'name tier');

    await logAudit({
      req,
      clientId: bucket.clientId?._id || bucket.clientId,
      action: 'SPACE_BUCKET_CREATED',
      resourceType: 'Space',
      resourceId: bucket._id,
      resourceName: bucket.name,
      details: { provider: bucket.provider, region: bucket.region, visibility: bucket.visibility },
    });

    res.status(201).json({ success: true, data: serializeBucket(bucket, { includeBlobs: true }) });
  } catch (err) {
    next(err);
  }
};

// @desc    Get single Space bucket and its blobs (supports ?prefix=&search=)
// @route   GET /api/spaces/:id
// @access  Private (scoped)
const getSpaceById = async (req, res, next) => {
  try {
    const bucket = await StorageBucket.findById(req.params.id)
      .populate('clientId', 'name tier')
      .populate('createdBy', 'name email');

    if (!bucket) {
      return res.status(404).json({ success: false, error: 'Space bucket not found' });
    }

    const prefix = req.query.prefix ? String(req.query.prefix) : '';
    const search = req.query.search ? String(req.query.search).toLowerCase() : '';

    const s3 = getS3Config(bucket);
    const data = serializeBucket(bucket, { includeBlobs: true });

    if (s3) {
      try {
        const remoteBlobs = await s3Client.listObjects(s3.creds, {
          endpoint: s3.endpoint,
          region: s3.region,
          bucket: s3.bucket,
          prefix,
        });
        data.liveSync = true;
        data.blobs = remoteBlobs
          .filter((b) => !search || b.key.toLowerCase().includes(search))
          .sort((a, b) => new Date(b.lastModified) - new Date(a.lastModified));
        data.totalObjects = data.blobs.length;
        data.totalBytes = data.blobs.reduce((sum, b) => sum + (b.sizeBytes || 0), 0);
        return res.json({ success: true, data });
      } catch (s3Err) {
        data.liveSyncError = s3Err.message;
      }
    }

    data.blobs = (data.blobs || [])
      .filter((b) => (!prefix || b.key.startsWith(prefix)) && (!search || b.key.toLowerCase().includes(search)))
      .sort((a, b) => new Date(b.lastModified) - new Date(a.lastModified));

    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
};

// @desc    Update Space bucket settings (visibility, CDN, versioning, quota)
// @route   PATCH /api/spaces/:id
// @access  Private (scoped)
const updateSpace = async (req, res, next) => {
  try {
    const bucket = await StorageBucket.findById(req.params.id);
    if (!bucket) {
      return res.status(404).json({ success: false, error: 'Space bucket not found' });
    }

    const { visibility, cdnEnabled, versioning, quotaGb, region, endpoint } = req.body;
    if (visibility && ['private', 'public-read'].includes(visibility)) bucket.visibility = visibility;
    if (typeof cdnEnabled === 'boolean') bucket.cdnEnabled = cdnEnabled;
    if (typeof versioning === 'boolean') bucket.versioning = versioning;
    if (quotaGb != null && Number(quotaGb) >= 1) bucket.quotaGb = Number(quotaGb);
    if (region !== undefined) bucket.region = String(region).trim();
    if (endpoint !== undefined) bucket.endpoint = String(endpoint).trim();

    await bucket.save();
    await bucket.populate('clientId', 'name tier');

    await logAudit({
      req,
      clientId: bucket.clientId?._id || bucket.clientId,
      action: 'SPACE_BUCKET_UPDATED',
      resourceType: 'Space',
      resourceId: bucket._id,
      resourceName: bucket.name,
      details: { visibility: bucket.visibility, cdnEnabled: bucket.cdnEnabled, versioning: bucket.versioning, quotaGb: bucket.quotaGb },
    });

    res.json({ success: true, data: serializeBucket(bucket, { includeBlobs: true }) });
  } catch (err) {
    next(err);
  }
};

// @desc    Delete Space bucket
// @route   DELETE /api/spaces/:id?force=true
// @access  Private (scoped)
const deleteSpace = async (req, res, next) => {
  try {
    const bucket = await StorageBucket.findById(req.params.id);
    if (!bucket) {
      return res.status(404).json({ success: false, error: 'Space bucket not found' });
    }

    if (bucket.blobs.length > 0 && req.query.force !== 'true') {
      return res.status(400).json({
        success: false,
        error: `Bucket '${bucket.name}' contains ${bucket.blobs.length} blob(s). Delete objects first or pass force=true.`,
      });
    }

    const clientId = bucket.clientId;
    const name = bucket.name;
    await bucket.deleteOne();

    await logAudit({
      req,
      clientId,
      action: 'SPACE_BUCKET_DELETED',
      resourceType: 'Space',
      resourceId: req.params.id,
      resourceName: name,
    });

    res.json({ success: true, message: `Bucket '${name}' deleted` });
  } catch (err) {
    next(err);
  }
};

// @desc    Upload or register a blob object in a Space bucket
// @route   POST /api/spaces/:id/blobs
// @access  Private (scoped)
const uploadBlob = async (req, res, next) => {
  try {
    const bucket = await StorageBucket.findById(req.params.id);
    if (!bucket) {
      return res.status(404).json({ success: false, error: 'Space bucket not found' });
    }

    const {
      key,
      content = '',
      sizeBytes,
      contentType = 'application/octet-stream',
      visibility,
      storageClass = 'Standard',
    } = req.body;

    const cleanKey = String(key || '').trim().replace(/^\/+/, '');
    if (!cleanKey || cleanKey.includes('..')) {
      return res.status(400).json({ success: false, error: 'A valid object key (e.g. backups/db.sql) is required' });
    }

    const rawText = typeof content === 'string' ? content : JSON.stringify(content);
    const computedSize = sizeBytes != null ? Math.max(0, Number(sizeBytes)) : Buffer.byteLength(rawText, 'utf8');
    const previewText = Buffer.byteLength(rawText, 'utf8') <= MAX_INLINE_BYTES ? rawText : rawText.slice(0, MAX_INLINE_BYTES);

    const currentBytes = bucket.blobs.reduce((s, b) => s + (Number(b.sizeBytes) || 0), 0);
    const quotaBytes = (bucket.quotaGb || 250) * 1024 * 1024 * 1024;
    if (currentBytes + computedSize > quotaBytes) {
      return res.status(400).json({ success: false, error: `Upload exceeds bucket quota of ${bucket.quotaGb} GB` });
    }

    let etag = crypto.createHash('md5').update(`${cleanKey}:${computedSize}:${Date.now()}`).digest('hex');
    const blobVisibility = visibility && ['private', 'public-read'].includes(visibility) ? visibility : bucket.visibility;

    const s3 = getS3Config(bucket);
    if (s3) {
      const uploaded = await s3Client.putObject(s3.creds, {
        endpoint: s3.endpoint,
        region: s3.region,
        bucket: s3.bucket,
        key: cleanKey,
        body: rawText,
        contentType: String(contentType).trim(),
        acl: blobVisibility,
      });
      if (uploaded.etag) etag = uploaded.etag;
    }

    const existingIdx = bucket.blobs.findIndex((b) => b.key === cleanKey);
    const nextBlob = {
      key: cleanKey,
      sizeBytes: computedSize,
      contentType: String(contentType).trim(),
      etag,
      visibility: blobVisibility,
      storageClass: ['Standard', 'Infrequent Access', 'Archive'].includes(storageClass) ? storageClass : 'Standard',
      previewText,
      uploadedBy: req.user._id,
      lastModified: new Date(),
    };

    if (existingIdx >= 0) {
      bucket.blobs[existingIdx] = nextBlob;
    } else {
      bucket.blobs.push(nextBlob);
    }

    await bucket.save();
    await bucket.populate('clientId', 'name tier');

    await logAudit({
      req,
      clientId: bucket.clientId?._id || bucket.clientId,
      action: 'SPACE_BLOB_UPLOADED',
      resourceType: 'Space',
      resourceId: bucket._id,
      resourceName: `${bucket.name}/${cleanKey}`,
      details: { key: cleanKey, sizeBytes: computedSize, visibility: blobVisibility },
    });

    res.status(201).json({ success: true, data: serializeBucket(bucket, { includeBlobs: true }) });
  } catch (err) {
    next(err);
  }
};

// @desc    Update blob visibility or storage class
// @route   PATCH /api/spaces/:id/blobs
// @access  Private (scoped)
const updateBlob = async (req, res, next) => {
  try {
    const bucket = await StorageBucket.findById(req.params.id);
    if (!bucket) {
      return res.status(404).json({ success: false, error: 'Space bucket not found' });
    }

    const { key, visibility, storageClass } = req.body;
    const blob = bucket.blobs.find((b) => b.key === key);
    if (!blob) {
      return res.status(404).json({ success: false, error: 'Blob object not found' });
    }

    if (visibility && ['private', 'public-read'].includes(visibility)) blob.visibility = visibility;
    if (storageClass && ['Standard', 'Infrequent Access', 'Archive'].includes(storageClass)) blob.storageClass = storageClass;
    blob.lastModified = new Date();

    await bucket.save();
    await bucket.populate('clientId', 'name tier');

    res.json({ success: true, data: serializeBucket(bucket, { includeBlobs: true }) });
  } catch (err) {
    next(err);
  }
};

// @desc    Delete blob object from bucket
// @route   DELETE /api/spaces/:id/blobs?key=...
// @access  Private (scoped)
const deleteBlob = async (req, res, next) => {
  try {
    const bucket = await StorageBucket.findById(req.params.id);
    if (!bucket) {
      return res.status(404).json({ success: false, error: 'Space bucket not found' });
    }

    const key = req.query.key || req.body?.key;
    if (!key) return res.status(400).json({ success: false, error: 'Blob key is required' });

    const s3 = getS3Config(bucket);
    if (s3) {
      await s3Client.deleteObject(s3.creds, {
        endpoint: s3.endpoint,
        region: s3.region,
        bucket: s3.bucket,
        key,
      });
    }

    const idx = bucket.blobs.findIndex((b) => b.key === key);
    if (idx < 0 && !s3) {
      return res.status(404).json({ success: false, error: 'Blob object not found' });
    }
    if (idx >= 0) bucket.blobs.splice(idx, 1);
    await bucket.save();
    await bucket.populate('clientId', 'name tier');

    await logAudit({
      req,
      clientId: bucket.clientId?._id || bucket.clientId,
      action: 'SPACE_BLOB_DELETED',
      resourceType: 'Space',
      resourceId: bucket._id,
      resourceName: `${bucket.name}/${key}`,
      details: { key },
    });

    res.json({ success: true, data: serializeBucket(bucket, { includeBlobs: true }) });
  } catch (err) {
    next(err);
  }
};

// @desc    Generate pre-signed URL for a blob object
// @route   POST /api/spaces/:id/blobs/presign  { key, expiresInSeconds? }
// @access  Private (scoped)
const presignBlob = async (req, res, next) => {
  try {
    const bucket = await StorageBucket.findById(req.params.id);
    if (!bucket) {
      return res.status(404).json({ success: false, error: 'Space bucket not found' });
    }
    const { key, expiresInSeconds = 3600 } = req.body;
    const ttl = Math.min(86400 * 7, Math.max(60, Number(expiresInSeconds) || 3600));
    const s3 = getS3Config(bucket);
    if (s3 && key) {
      const url = s3Client.getPresignedUrl(s3.creds, {
        endpoint: s3.endpoint,
        region: s3.region,
        bucket: s3.bucket,
        key,
        expiresInSeconds: ttl,
      });
      return res.json({
        success: true,
        data: { key, expiresAt: new Date(Date.now() + ttl * 1000).toISOString(), url, external: true },
      });
    }

    const blob = bucket.blobs.find((b) => b.key === key);
    if (!blob) {
      return res.status(404).json({ success: false, error: 'Blob object not found' });
    }
    const expires = Math.floor(Date.now() / 1000) + ttl;
    const sig = signBlobAccess(bucket._id.toString(), blob.key, expires);
    const pathUrl = `/api/spaces/${bucket._id}/blobs/download?key=${encodeURIComponent(blob.key)}&expires=${expires}&sig=${sig}`;

    res.json({
      success: true,
      data: {
        key: blob.key,
        expiresAt: new Date(expires * 1000).toISOString(),
        url: pathUrl,
      },
    });
  } catch (err) {
    next(err);
  }
};

// @desc    Download a blob via signed URL or public-read visibility
// @route   GET /api/spaces/:id/blobs/download?key=...&expires=...&sig=...
// @access  Public (verified by HMAC signature or public-read ACL)
const downloadBlob = async (req, res, next) => {
  try {
    const { key, expires, sig } = req.query;
    if (!mongoose.isValidObjectId(req.params.id) || !key) {
      return res.status(404).json({ success: false, error: 'Blob not found' });
    }

    const bucket = await StorageBucket.findById(req.params.id);
    if (!bucket) return res.status(404).json({ success: false, error: 'Blob not found' });

    const blob = bucket.blobs.find((b) => b.key === key);
    if (!blob) return res.status(404).json({ success: false, error: 'Blob not found' });

    const isPublic = bucket.visibility === 'public-read' && blob.visibility === 'public-read';
    if (!isPublic) {
      const exp = Number(expires);
      if (!sig || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
        return res.status(403).json({ success: false, error: 'Signed link is missing or expired' });
      }
      const expected = signBlobAccess(bucket._id.toString(), blob.key, exp);
      if (expected !== sig) {
        return res.status(403).json({ success: false, error: 'Invalid signature' });
      }
    }

    const filename = blob.key.split('/').pop() || 'object.bin';
    res.setHeader('Content-Type', blob.contentType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/"/g, '')}"`);
    res.send(blob.previewText || '');
  } catch (err) {
    next(err);
  }
};

module.exports = {
  listSpaces,
  createSpace,
  getSpaceById,
  updateSpace,
  deleteSpace,
  uploadBlob,
  updateBlob,
  deleteBlob,
  presignBlob,
  downloadBlob,
};

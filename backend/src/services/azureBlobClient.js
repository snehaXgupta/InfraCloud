/**
 * Lightweight Azure Blob Storage REST client (pure Node crypto + fetch).
 * Authenticates with SharedKey (Account Name + Account Key or Connection String)
 * and generates Service SAS URLs for time-limited downloads.
 */
const crypto = require('crypto');

const API_VERSION = '2023-11-03';

const encodeBlobPath = (str) =>
  String(str || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');

/**
 * Parse either a Connection String or explicit (accountName, accountKey, endpoint).
 * Supports Azurite/custom HTTP endpoints as well as standard *.blob.core.windows.net.
 */
const parseCredentials = ({ endpoint = '', accessKey = '', secretKey = '' }) => {
  const rawConn = [secretKey, accessKey, endpoint].find((v) => /AccountName=.*AccountKey=/i.test(String(v || '')));
  let accountName = String(accessKey || '').trim();
  let accountKey = String(secretKey || '').trim();
  let resolvedEndpoint = String(endpoint || '').trim();

  if (rawConn) {
    const parts = Object.fromEntries(
      String(rawConn)
        .split(';')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => {
          const idx = p.indexOf('=');
          return idx > 0 ? [p.slice(0, idx).trim(), p.slice(idx + 1).trim()] : [p, ''];
        })
    );
    if (parts.AccountName) accountName = parts.AccountName;
    if (parts.AccountKey) accountKey = parts.AccountKey;
    if (!resolvedEndpoint && accountName) {
      const proto = parts.DefaultEndpointsProtocol || 'https';
      const suffix = parts.EndpointSuffix || 'core.windows.net';
      resolvedEndpoint = `${proto}://${accountName}.blob.${suffix}`;
    }
  }

  if (!resolvedEndpoint && accountName) {
    resolvedEndpoint = `https://${accountName}.blob.core.windows.net`;
  }

  if (resolvedEndpoint && !/^https?:\/\//i.test(resolvedEndpoint)) {
    resolvedEndpoint = `https://${resolvedEndpoint}`;
  }
  resolvedEndpoint = resolvedEndpoint.replace(/\/+$/, '');

  if (!accountName && resolvedEndpoint) {
    try {
      const u = new URL(resolvedEndpoint);
      accountName = u.hostname.split('.')[0];
    } catch {
      // keep empty
    }
  }

  if (!accountName || !accountKey) {
    throw new Error('Azure Storage Account Name and Account Key (or Connection String) are required');
  }

  return { accountName, accountKey, endpoint: resolvedEndpoint };
};

const signSharedKey = ({
  method,
  accountName,
  accountKey,
  container,
  key = '',
  query = {},
  headers = {},
  contentLength = 0,
  contentType = '',
}) => {
  const canonicalHeadersList = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase(), String(v).trim()])
    .filter(([k]) => k.startsWith('x-ms-'))
    .sort(([a], [b]) => a.localeCompare(b));

  const canonicalizedHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join('');

  const resourcePath = key
    ? `/${accountName}/${container}/${encodeBlobPath(key)}`
    : `/${accountName}/${container}`;

  const canonicalQuery = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => [k.toLowerCase(), String(v)])
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `\n${k}:${v}`)
    .join('');

  const canonicalizedResource = `${resourcePath}${canonicalQuery}`;

  const stringToSign = [
    method.toUpperCase(),
    '', // Content-Encoding
    '', // Content-Language
    contentLength > 0 ? String(contentLength) : '',
    '', // Content-MD5
    contentType || '',
    '', // Date (using x-ms-date)
    '', // If-Modified-Since
    '', // If-Match
    '', // If-None-Match
    '', // If-Unmodified-Since
    '', // Range
    `${canonicalizedHeaders}${canonicalizedResource}`,
  ].join('\n');

  const keyBuf = Buffer.from(accountKey, 'base64');
  const signature = crypto.createHmac('sha256', keyBuf).update(stringToSign, 'utf8').digest('base64');
  return `SharedKey ${accountName}:${signature}`;
};

const buildUrl = ({ endpoint, container, key = '', query = {} }) => {
  const basePath = key ? `/${encodeURIComponent(container)}/${encodeBlobPath(key)}` : `/${encodeURIComponent(container)}`;
  const qs = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return `${endpoint}${basePath}${qs ? `?${qs}` : ''}`;
};

const extractTag = (xml, tag) => {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1] : '';
};

const mapStorageClass = (accessTier) => {
  const t = String(accessTier || '').toLowerCase();
  if (t === 'cool' || t === 'cold') return 'Infrequent Access';
  if (t === 'archive') return 'Archive';
  return 'Standard';
};

const listObjects = async (creds, { endpoint, bucket, prefix = '', maxPages = 4 }) => {
  const cfg = parseCredentials({ endpoint, accessKey: creds.accessKey, secretKey: creds.secretKey });
  const container = bucket;
  const all = [];
  let marker = '';

  for (let page = 0; page < maxPages; page++) {
    const query = {
      restype: 'container',
      comp: 'list',
      maxresults: '500',
      ...(prefix ? { prefix } : {}),
      ...(marker ? { marker } : {}),
    };
    const headers = {
      'x-ms-date': new Date().toUTCString(),
      'x-ms-version': API_VERSION,
    };
    headers.Authorization = signSharedKey({
      method: 'GET',
      accountName: cfg.accountName,
      accountKey: cfg.accountKey,
      container,
      query,
      headers,
    });

    const url = buildUrl({ endpoint: cfg.endpoint, container, query });
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    const xml = await res.text();

    if (!res.ok) {
      const errCode = extractTag(xml, 'Code');
      const errMsg = extractTag(xml, 'Message') || xml.slice(0, 200);
      const err = new Error(`Azure Blob List failed (${res.status}): ${errMsg}`);
      err.code = errCode;
      err.status = res.status;
      throw err;
    }

    const blocks = xml.match(/<Blob>[\s\S]*?<\/Blob>/g) || [];
    for (const b of blocks) {
      const lm = extractTag(b, 'Last-Modified');
      all.push({
        key: extractTag(b, 'Name'),
        sizeBytes: Number(extractTag(b, 'Content-Length') || 0),
        lastModified: lm ? new Date(lm) : new Date(),
        etag: extractTag(b, 'Etag').replace(/&quot;|"/g, ''),
        storageClass: mapStorageClass(extractTag(b, 'AccessTier')),
        visibility: 'private',
        contentType: extractTag(b, 'Content-Type') || 'application/octet-stream',
      });
    }

    marker = extractTag(xml, 'NextMarker').trim();
    if (!marker) break;
  }

  return all;
};

const ensureContainer = async (creds, { endpoint, bucket, acl = 'private' }) => {
  const cfg = parseCredentials({ endpoint, accessKey: creds.accessKey, secretKey: creds.secretKey });
  const query = { restype: 'container' };
  const headers = {
    'x-ms-date': new Date().toUTCString(),
    'x-ms-version': API_VERSION,
    ...(acl === 'public-read' ? { 'x-ms-blob-public-access': 'blob' } : {}),
  };
  headers.Authorization = signSharedKey({
    method: 'PUT',
    accountName: cfg.accountName,
    accountKey: cfg.accountKey,
    container: bucket,
    query,
    headers,
  });

  const url = buildUrl({ endpoint: cfg.endpoint, container: bucket, query });
  const res = await fetch(url, { method: 'PUT', headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok && res.status !== 409) {
    const errText = await res.text();
    throw new Error(`Azure Create Container failed (${res.status}): ${extractTag(errText, 'Message') || errText.slice(0, 200)}`);
  }
  return { endpoint: cfg.endpoint, accountName: cfg.accountName };
};

const setContainerVisibility = async (creds, { endpoint, bucket, acl = 'private' }) => {
  const cfg = parseCredentials({ endpoint, accessKey: creds.accessKey, secretKey: creds.secretKey });
  const query = { restype: 'container', comp: 'acl' };
  const headers = {
    'x-ms-date': new Date().toUTCString(),
    'x-ms-version': API_VERSION,
    ...(acl === 'public-read' ? { 'x-ms-blob-public-access': 'blob' } : {}),
  };
  headers.Authorization = signSharedKey({
    method: 'PUT',
    accountName: cfg.accountName,
    accountKey: cfg.accountKey,
    container: bucket,
    query,
    headers,
  });

  const url = buildUrl({ endpoint: cfg.endpoint, container: bucket, query });
  const res = await fetch(url, { method: 'PUT', headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Azure Set Container ACL failed (${res.status}): ${extractTag(errText, 'Message') || errText.slice(0, 200)}`);
  }
};

const putObject = async (creds, { endpoint, bucket, key, body = '', contentType = 'application/octet-stream' }) => {
  const cfg = parseCredentials({ endpoint, accessKey: creds.accessKey, secretKey: creds.secretKey });
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body || ''), 'utf8');
  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(buf.length),
    'x-ms-blob-type': 'BlockBlob',
    'x-ms-date': new Date().toUTCString(),
    'x-ms-version': API_VERSION,
  };
  headers.Authorization = signSharedKey({
    method: 'PUT',
    accountName: cfg.accountName,
    accountKey: cfg.accountKey,
    container: bucket,
    key,
    headers,
    contentLength: buf.length,
    contentType,
  });

  const url = buildUrl({ endpoint: cfg.endpoint, container: bucket, key });
  const res = await fetch(url, { method: 'PUT', headers, body: buf, signal: AbortSignal.timeout(60000) });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Azure PutBlob failed (${res.status}): ${extractTag(errText, 'Message') || errText.slice(0, 200)}`);
  }
  return { etag: (res.headers.get('etag') || '').replace(/"/g, '') };
};

const deleteObject = async (creds, { endpoint, bucket, key }) => {
  const cfg = parseCredentials({ endpoint, accessKey: creds.accessKey, secretKey: creds.secretKey });
  const headers = {
    'x-ms-date': new Date().toUTCString(),
    'x-ms-version': API_VERSION,
  };
  headers.Authorization = signSharedKey({
    method: 'DELETE',
    accountName: cfg.accountName,
    accountKey: cfg.accountKey,
    container: bucket,
    key,
    headers,
  });

  const url = buildUrl({ endpoint: cfg.endpoint, container: bucket, key });
  const res = await fetch(url, { method: 'DELETE', headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok && res.status !== 202 && res.status !== 404) {
    const errText = await res.text();
    throw new Error(`Azure DeleteBlob failed (${res.status}): ${extractTag(errText, 'Message') || errText.slice(0, 200)}`);
  }
};

const getPresignedUrl = (creds, { endpoint, bucket, key, expiresInSeconds = 3600, permissions = 'r' }) => {
  const cfg = parseCredentials({ endpoint, accessKey: creds.accessKey, secretKey: creds.secretKey });
  const ttl = Math.min(604800, Math.max(60, Number(expiresInSeconds) || 3600));
  const fmtIso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const st = fmtIso(new Date(Date.now() - 5 * 60 * 1000));
  const se = fmtIso(new Date(Date.now() + ttl * 1000));
  const spr = cfg.endpoint.startsWith('http://') ? 'https,http' : 'https';
  const canonicalizedResource = `/blob/${cfg.accountName}/${bucket}/${key}`;

  const stringToSign = [
    permissions, // sp
    st, // st
    se, // se
    canonicalizedResource,
    '', // si
    '', // sip
    spr,
    API_VERSION, // sv
    'b', // sr (blob)
    '', // snapshot time
    '', // ses
    '', // rscc
    '', // rscd
    '', // rsce
    '', // rscl
    '', // rsct
  ].join('\n');

  const sig = crypto
    .createHmac('sha256', Buffer.from(cfg.accountKey, 'base64'))
    .update(stringToSign, 'utf8')
    .digest('base64');

  const params = new URLSearchParams({
    sv: API_VERSION,
    st,
    se,
    sr: 'b',
    sp: permissions,
    spr,
    sig,
  });

  return `${buildUrl({ endpoint: cfg.endpoint, container: bucket, key })}?${params.toString()}`;
};

module.exports = {
  parseCredentials,
  listObjects,
  ensureContainer,
  setContainerVisibility,
  putObject,
  deleteObject,
  getPresignedUrl,
};

/**
 * Lightweight S3-compatible Signature V4 client (pure Node crypto + fetch).
 * Works with DigitalOcean Spaces, AWS S3, Cloudflare R2, and MinIO.
 */
const crypto = require('crypto');

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

const encodeS3Path = (str) =>
  String(str || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');

const deriveSigningKey = (secretKey, dateStamp, region, service = 's3') => {
  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
};

const parseEndpoint = (endpoint, bucket) => {
  const raw = String(endpoint || '').trim().replace(/\/+$/, '');
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const url = new URL(withProto);
  // Path-style URL: https://endpoint/bucket/key (works across DigitalOcean Spaces, S3, MinIO)
  const baseHost = url.host;
  const origin = `${url.protocol}//${baseHost}`;
  return { origin, host: baseHost, bucketPrefix: `/${encodeURIComponent(bucket)}` };
};

const signRequest = ({
  method,
  endpoint,
  region = 'us-east-1',
  bucket,
  key = '',
  query = {},
  headers = {},
  body = '',
  accessKey,
  secretKey,
}) => {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const { origin, host, bucketPrefix } = parseEndpoint(endpoint, bucket);

  const canonicalUri = key ? `${bucketPrefix}/${encodeS3Path(key)}` : bucketPrefix;
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(query[k])}`)
    .join('&');

  const payloadHash = sha256Hex(body == null ? '' : body);
  const allHeaders = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])),
  };

  const signedHeaderKeys = Object.keys(allHeaders).sort();
  const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${allHeaders[k]}\n`).join('');
  const signedHeaders = signedHeaderKeys.join(';');

  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = deriveSigningKey(secretKey, dateStamp, region);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  allHeaders.authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  delete allHeaders.host;

  const fullUrl = `${origin}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
  return { url: fullUrl, headers: allHeaders };
};

const extractTag = (xml, tag) => {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? m[1] : '';
};

const listObjects = async (creds, { endpoint, region = 'us-east-1', bucket, prefix = '', maxPages = 4 }) => {
  const all = [];
  let continuationToken = '';

  for (let page = 0; page < maxPages; page++) {
    const query = { 'list-type': '2', 'max-keys': '500' };
    if (prefix) query.prefix = prefix;
    if (continuationToken) query['continuation-token'] = continuationToken;

    const signed = signRequest({
      method: 'GET',
      endpoint,
      region,
      bucket,
      query,
      accessKey: creds.accessKey,
      secretKey: creds.secretKey,
    });

    const res = await fetch(signed.url, { headers: signed.headers, signal: AbortSignal.timeout(15000) });
    const xml = await res.text();
    if (!res.ok) {
      throw new Error(`S3 ListObjects failed (${res.status}): ${extractTag(xml, 'Message') || xml.slice(0, 200)}`);
    }

    const blocks = xml.match(/<Contents>[\s\S]*?<\/Contents>/g) || [];
    for (const b of blocks) {
      all.push({
        key: extractTag(b, 'Key'),
        sizeBytes: Number(extractTag(b, 'Size') || 0),
        lastModified: extractTag(b, 'LastModified') ? new Date(extractTag(b, 'LastModified')) : new Date(),
        etag: extractTag(b, 'ETag').replace(/&quot;|"/g, ''),
        storageClass: extractTag(b, 'StorageClass') || 'Standard',
        visibility: 'private',
        contentType: 'application/octet-stream',
      });
    }

    const truncated = extractTag(xml, 'IsTruncated').toLowerCase() === 'true';
    continuationToken = truncated ? extractTag(xml, 'NextContinuationToken') : '';
    if (!continuationToken) break;
  }

  return all;
};

const putObject = async (creds, { endpoint, region = 'us-east-1', bucket, key, body = '', contentType = 'application/octet-stream', acl = 'private' }) => {
  const signed = signRequest({
    method: 'PUT',
    endpoint,
    region,
    bucket,
    key,
    body,
    headers: {
      'content-type': contentType,
      'x-amz-acl': acl === 'public-read' ? 'public-read' : 'private',
    },
    accessKey: creds.accessKey,
    secretKey: creds.secretKey,
  });

  const res = await fetch(signed.url, {
    method: 'PUT',
    headers: signed.headers,
    body,
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`S3 PutObject failed (${res.status}): ${extractTag(errText, 'Message') || errText.slice(0, 200)}`);
  }
  return { etag: (res.headers.get('etag') || '').replace(/"/g, '') };
};

const putObjectAcl = async (creds, { endpoint, region = 'us-east-1', bucket, key, acl = 'private' }) => {
  const signed = signRequest({
    method: 'PUT',
    endpoint,
    region,
    bucket,
    key,
    query: { acl: '' },
    headers: { 'x-amz-acl': acl === 'public-read' ? 'public-read' : 'private' },
    accessKey: creds.accessKey,
    secretKey: creds.secretKey,
  });

  const res = await fetch(signed.url, { method: 'PUT', headers: signed.headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`S3 PutObjectAcl failed (${res.status}): ${extractTag(errText, 'Message') || errText.slice(0, 200)}`);
  }
};

const deleteObject = async (creds, { endpoint, region = 'us-east-1', bucket, key }) => {
  const signed = signRequest({
    method: 'DELETE',
    endpoint,
    region,
    bucket,
    key,
    accessKey: creds.accessKey,
    secretKey: creds.secretKey,
  });

  const res = await fetch(signed.url, { method: 'DELETE', headers: signed.headers, signal: AbortSignal.timeout(15000) });
  if (!res.ok && res.status !== 204) {
    const errText = await res.text();
    throw new Error(`S3 DeleteObject failed (${res.status}): ${extractTag(errText, 'Message') || errText.slice(0, 200)}`);
  }
};

const getPresignedUrl = (creds, { endpoint, region = 'us-east-1', bucket, key, expiresInSeconds = 3600 }) => {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const { origin, host, bucketPrefix } = parseEndpoint(endpoint, bucket);
  const canonicalUri = `${bucketPrefix}/${encodeS3Path(key)}`;
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

  const queryParams = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${creds.accessKey}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(Math.min(604800, Math.max(60, Number(expiresInSeconds) || 3600))),
    'X-Amz-SignedHeaders': 'host',
  };

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(queryParams[k])}`)
    .join('&');

  const canonicalRequest = ['GET', canonicalUri, canonicalQuery, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const signingKey = deriveSigningKey(creds.secretKey, dateStamp, region);
  const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return `${origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
};

module.exports = {
  signRequest,
  listObjects,
  putObject,
  putObjectAcl,
  deleteObject,
  getPresignedUrl,
};

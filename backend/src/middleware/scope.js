/**
 * Tenant & per-server scoping (Role + Scope + Action).
 * Platform Admin and Auditor see every client and server; every other role only sees the
 * clients in user.assignedClients, and if user.assignedServers is non-empty, only those
 * specific servers within their assigned clients. Out-of-scope resources answer 404.
 */
const mongoose = require('mongoose');
const Server = require('../models/Server');
const Project = require('../models/Project');
const Environment = require('../models/Environment');
const Alert = require('../models/Alert');
const Operation = require('../models/Operation');
const StorageBucket = require('../models/StorageBucket');
const SshKey = require('../models/SshKey');

const GLOBAL_ROLES = ['Platform Admin', 'Auditor'];

const isGlobal = (user) => GLOBAL_ROLES.includes(user?.role);

const allowedClientIds = (user) => (user?.assignedClients || []).map((id) => id.toString());

const allowedServerIds = (user) => (user?.assignedServers || []).map((id) => id.toString());

const hasServerRestriction = (user) => !isGlobal(user) && allowedServerIds(user).length > 0;

const allowedSpaceIds = (user) => (user?.assignedSpaces || []).map((id) => id.toString());

const hasSpaceRestriction = (user) => !isGlobal(user) && allowedSpaceIds(user).length > 0;

const canAccessClient = (user, clientId) =>
  isGlobal(user) || (clientId != null && allowedClientIds(user).includes(clientId.toString()));

const canAccessServer = (user, server) => {
  if (isGlobal(user)) return true;
  if (!server) return false;
  const clientId = server.clientId?._id || server.clientId;
  if (!canAccessClient(user, clientId)) return false;
  if (hasServerRestriction(user)) {
    const sid = (server._id || server).toString();
    return allowedServerIds(user).includes(sid);
  }
  return true;
};

/** Mongo filter restricting a query to the caller's clients ({} for global roles). */
const clientFilter = (req, field = 'clientId') =>
  isGlobal(req.user) ? {} : { [field]: { $in: req.user.assignedClients || [] } };

/** Mongo filter restricting Server queries to the caller's clients AND optional assignedServers. */
const serverScopeFilter = (req, field = '_id') => {
  if (isGlobal(req.user)) return {};
  const filter = { ...clientFilter(req) };
  if (hasServerRestriction(req.user)) {
    filter[field] = { $in: req.user.assignedServers };
  }
  return filter;
};

/** Mongo filter restricting StorageBucket queries to the caller's clients AND optional assignedSpaces. */
const spaceScopeFilter = (req, field = '_id') => {
  if (isGlobal(req.user)) return {};
  const filter = { ...clientFilter(req) };
  if (hasSpaceRestriction(req.user)) {
    filter[field] = { $in: req.user.assignedSpaces };
  }
  return filter;
};

/** Filter for models that only reference a server (operations, cost snapshots). */
const serverFilter = async (req, field = 'serverId') => {
  if (isGlobal(req.user)) return {};
  const ids = await Server.find(serverScopeFilter(req, '_id')).distinct('_id');
  return { [field]: { $in: ids } };
};

/** Scope filter for Alert queries (supports server alerts, storage bucket alerts, and project/cost alerts). */
const alertScopeFilter = async (req) => {
  if (isGlobal(req.user)) return {};
  const [serverIds, spaceIds] = await Promise.all([
    Server.find(serverScopeFilter(req, '_id')).distinct('_id'),
    StorageBucket.find(spaceScopeFilter(req, '_id')).distinct('_id'),
  ]);
  const clientIds = req.user.assignedClients || [];
  return {
    $or: [
      { serverId: { $in: serverIds } },
      { spaceId: { $in: spaceIds } },
      { serverId: null, spaceId: null, clientId: { $in: clientIds } },
    ],
  };
};

// Scope resolvers per resource type returning { clientId, serverId? }
const resolvers = {
  client: async (id) => ({ clientId: id }),
  server: async (id) => {
    const s = await Server.findById(id).select('clientId').lean();
    return s ? { clientId: s.clientId, serverId: id } : null;
  },
  project: async (id) => {
    const p = await Project.findById(id).select('clientId').lean();
    return p ? { clientId: p.clientId } : null;
  },
  environment: async (id) => {
    const env = await Environment.findById(id).select('projectId').lean();
    return env ? resolvers.project(env.projectId) : null;
  },
  alert: async (id) => {
    const alert = await Alert.findById(id).select('clientId serverId spaceId').lean();
    if (!alert) return null;
    if (alert.clientId) return { clientId: alert.clientId, serverId: alert.serverId, spaceId: alert.spaceId };
    if (alert.spaceId) return resolvers.space(alert.spaceId);
    return alert.serverId ? resolvers.server(alert.serverId) : null;
  },
  operation: async (id) => {
    const op = await Operation.findById(id).select('serverId').lean();
    return op ? resolvers.server(op.serverId) : null;
  },
  space: async (id) => {
    const bucket = await StorageBucket.findById(id).select('clientId').lean();
    return bucket ? { clientId: bucket.clientId, spaceId: id } : null;
  },
  sshKey: async (id) => {
    const key = await SshKey.findById(id).select('clientId').lean();
    return key ? { clientId: key.clientId } : null;
  },
};

const notFound = (res) => res.status(404).json({ success: false, error: 'Resource not found' });

/**
 * Guard a route by the resource it addresses.
 * @param {keyof resolvers} type
 * @param {(req) => string} pickId  where the id comes from (default: req.params.id)
 */
const requireScope = (type, pickId = (req) => req.params.id) => async (req, res, next) => {
  try {
    // Client SSH keys stay private to explicit workspace members even for global Platform Admin / Auditor
    if (isGlobal(req.user) && type !== 'sshKey') return next();
    const id = pickId(req);
    if (!id) return next(); // nothing to check; controller validates required fields
    if (!mongoose.isValidObjectId(id)) return notFound(res);
    const resolved = await resolvers[type](id);
    const hasAccess = type === 'sshKey'
      ? resolved?.clientId != null && allowedClientIds(req.user).includes(resolved.clientId.toString())
      : resolved && canAccessClient(req.user, resolved.clientId);
    if (!resolved || !hasAccess) return notFound(res);
    if (resolved.serverId && hasServerRestriction(req.user)) {
      if (!allowedServerIds(req.user).includes(resolved.serverId.toString())) {
        return notFound(res);
      }
    }
    if (resolved.spaceId && hasSpaceRestriction(req.user)) {
      if (!allowedSpaceIds(req.user).includes(resolved.spaceId.toString())) {
        return notFound(res);
      }
    }
    next();
  } catch (err) {
    next(err);
  }
};

module.exports = {
  GLOBAL_ROLES,
  isGlobal,
  allowedClientIds,
  allowedServerIds,
  hasServerRestriction,
  allowedSpaceIds,
  hasSpaceRestriction,
  canAccessClient,
  canAccessServer,
  clientFilter,
  serverScopeFilter,
  spaceScopeFilter,
  serverFilter,
  alertScopeFilter,
  requireScope,
};

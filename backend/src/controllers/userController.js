const mongoose = require('mongoose');
const User = require('../models/User');
const Client = require('../models/Client');
const Server = require('../models/Server');
const StorageBucket = require('../models/StorageBucket');
const { getAllRolePermissions, getUserEffectivePermissions } = require('../services/rolePermissionService');
const { logAudit } = require('../services/auditService');
const { GLOBAL_ROLES, allowedClientIds } = require('../middleware/scope');
const { ROLES: R } = require('../middleware/auth');
const { validatePasswordStrength } = require('../middleware/security');

// Validates a list of client ids for scope assignment; returns null if any id is unknown.
const resolveClientIds = async (ids) => {
  if (ids === undefined) return undefined;
  if (!Array.isArray(ids)) return null;
  const unique = [...new Set(ids.map(String))];
  if (unique.length === 0) return [];
  const found = await Client.find({ _id: { $in: unique } }).distinct('_id').catch(() => null);
  return found && found.length === unique.length ? found : null;
};

// Validates a list of server ids and ensures they belong to the user's assignedClients.
const resolveServerIds = async (ids, clientIds = []) => {
  if (ids === undefined) return undefined;
  if (!Array.isArray(ids)) return null;
  const unique = [...new Set(ids.map(String))];
  if (unique.length === 0) return [];
  const query = { _id: { $in: unique } };
  if (Array.isArray(clientIds) && clientIds.length > 0) {
    query.clientId = { $in: clientIds };
  }
  const found = await Server.find(query).distinct('_id').catch(() => null);
  return found && found.length === unique.length ? found : null;
};

// Validates a list of storage bucket ids and ensures they belong to the user's assignedClients.
const resolveSpaceIds = async (ids, clientIds = []) => {
  if (ids === undefined) return undefined;
  if (!Array.isArray(ids)) return null;
  const unique = [...new Set(ids.map(String))];
  if (unique.length === 0) return [];
  const query = { _id: { $in: unique } };
  if (Array.isArray(clientIds) && clientIds.length > 0) {
    query.clientId = { $in: clientIds };
  }
  const found = await StorageBucket.find(query).distinct('_id').catch(() => null);
  return found && found.length === unique.length ? found : null;
};

const isTenantAdmin = (user) => user?.role === R.CLIENT_ADMIN;

// @desc    Get users with roles and effective permissions (Platform Admin sees all; Client Admin sees own clients)
// @route   GET /api/users
// @access  Private (Platform Admin, Client Admin)
const getUsers = async (req, res, next) => {
  try {
    const roleMatrix = await getAllRolePermissions();
    const callerClientIds = allowedClientIds(req.user);
    const { clientId } = req.query;

    if (clientId && !mongoose.isValidObjectId(clientId)) {
      return res.status(400).json({ success: false, error: 'Invalid clientId' });
    }
    if (clientId && isTenantAdmin(req.user) && !callerClientIds.includes(String(clientId))) {
      return res.status(404).json({ success: false, error: 'Client not found' });
    }

    const filter = isTenantAdmin(req.user)
      ? {
        role: { $nin: GLOBAL_ROLES },
        assignedClients: clientId || { $in: req.user.assignedClients || [] },
      }
      : clientId
        ? { role: { $nin: GLOBAL_ROLES }, assignedClients: clientId }
        : {};

    const users = await User.find(filter).select('-passwordHash').sort({ createdAt: -1 });

    const enriched = users.map((u) => {
      const obj = u.toObject();
      obj.effectivePermissions = getUserEffectivePermissions(u, roleMatrix);
      return obj;
    });

    const visibleMatrix = isTenantAdmin(req.user)
      ? Object.fromEntries(Object.entries(roleMatrix).filter(([roleName]) => !GLOBAL_ROLES.includes(roleName)))
      : roleMatrix;

    res.json({
      success: true,
      count: enriched.length,
      data: enriched,
      roleMatrix: visibleMatrix,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update user role, status, client scope, and optional per-server scope
// @route   PUT /api/users/:id/role
// @access  Private (Platform Admin, Client Admin)
const updateUserRole = async (req, res, next) => {
  try {
    const { role, status, customPermissions, password } = req.body;
    const user = await User.findById(req.params.id);

    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    if (password !== undefined && String(password).length > 0) {
      const pwdErr = validatePasswordStrength(password);
      if (pwdErr) {
        return res.status(400).json({ success: false, error: pwdErr });
      }
    }

    const callerClientIds = allowedClientIds(req.user);
    if (isTenantAdmin(req.user)) {
      const sharesClient = (user.assignedClients || []).some((id) => callerClientIds.includes(id.toString()));
      if (GLOBAL_ROLES.includes(user.role) || !sharesClient) {
        return res.status(404).json({ success: false, error: 'User not found' });
      }
      if (role && GLOBAL_ROLES.includes(role)) {
        return res.status(403).json({ success: false, error: 'Client Admins cannot assign global platform roles' });
      }
    }

    const assignedClients = await resolveClientIds(req.body.assignedClients);
    if (assignedClients === null) {
      return res.status(400).json({ success: false, error: 'assignedClients must be a list of existing client ids' });
    }
    if (isTenantAdmin(req.user) && assignedClients) {
      const outOfScope = assignedClients.some((id) => !callerClientIds.includes(id.toString()));
      if (outOfScope) {
        return res.status(403).json({ success: false, error: 'Cannot assign clients outside your workspace scope' });
      }
    }

    const nextRole = role || user.role;
    const nextClients = GLOBAL_ROLES.includes(nextRole)
      ? []
      : assignedClients !== undefined
        ? assignedClients
        : user.assignedClients;

    const assignedServers = await resolveServerIds(
      req.body.assignedServers,
      GLOBAL_ROLES.includes(nextRole) ? [] : nextClients
    );
    if (assignedServers === null) {
      return res.status(400).json({
        success: false,
        error: 'assignedServers must be existing server ids belonging to the assigned clients',
      });
    }

    const assignedSpaces = await resolveSpaceIds(
      req.body.assignedSpaces,
      GLOBAL_ROLES.includes(nextRole) ? [] : nextClients
    );
    if (assignedSpaces === null) {
      return res.status(400).json({
        success: false,
        error: 'assignedSpaces must be existing storage bucket ids belonging to the assigned clients',
      });
    }

    const previousRole = user.role;
    const previousClients = (user.assignedClients || []).map(String);
    const previousServers = (user.assignedServers || []).map(String);

    if (role) user.role = role;
    if (status) user.status = status;
    if (GLOBAL_ROLES.includes(user.role)) {
      user.assignedClients = [];
      user.assignedServers = [];
      user.assignedSpaces = [];
    } else {
      if (assignedClients !== undefined) user.assignedClients = assignedClients;
      if (assignedServers !== undefined) user.assignedServers = assignedServers;
      if (assignedSpaces !== undefined) user.assignedSpaces = assignedSpaces;
      // Drop any stale assignedServers / assignedSpaces no longer in assignedClients
      if (assignedClients !== undefined && assignedServers === undefined && user.assignedServers?.length) {
        const valid = await resolveServerIds(user.assignedServers, user.assignedClients);
        user.assignedServers = valid || [];
      }
      if (assignedClients !== undefined && assignedSpaces === undefined && user.assignedSpaces?.length) {
        const validSpaces = await resolveSpaceIds(user.assignedSpaces, user.assignedClients);
        user.assignedSpaces = validSpaces || [];
      }
    }
    if (customPermissions !== undefined) {
      const nextCustom = { ...customPermissions };
      if (isTenantAdmin(req.user)) {
        delete nextCustom.settings; // Client Admins cannot grant Platform Settings access
      }
      user.customPermissions = nextCustom;
    }

    const passwordUpdated = password !== undefined && String(password).length > 0;
    if (passwordUpdated) {
      user.passwordHash = String(password);
      user.passwordChangedAt = new Date();
      user.failedLoginAttempts = 0;
      user.lockUntil = undefined;
    }

    await user.save();

    const roleMatrix = await getAllRolePermissions();
    const enriched = user.toObject();
    enriched.effectivePermissions = getUserEffectivePermissions(user, roleMatrix);

    await logAudit({
      req,
      clientId: user.assignedClients?.[0],
      action: 'USER_ROLE_UPDATED',
      resourceType: 'User',
      resourceId: user._id,
      resourceName: user.name,
      status: 'Success',
      details: {
        previousRole,
        newRole: user.role,
        status: user.status,
        previousClients,
        assignedClients: user.assignedClients.map(String),
        previousServers,
        assignedServers: (user.assignedServers || []).map(String),
        customPermissions: user.customPermissions,
        passwordUpdated,
      },
    });

    res.json({
      success: true,
      data: enriched,
      message: 'User role and permissions updated successfully',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create new user
// @route   POST /api/users
// @access  Private (Platform Admin, Client Admin)
const createUser = async (req, res, next) => {
  try {
    const { name, email, password, role, customPermissions } = req.body;

    const pwdErr = validatePasswordStrength(password);
    if (pwdErr) {
      return res.status(400).json({ success: false, error: pwdErr });
    }

    const targetRole = role || 'Client Viewer';
    const callerClientIds = allowedClientIds(req.user);

    if (isTenantAdmin(req.user) && GLOBAL_ROLES.includes(targetRole)) {
      return res.status(403).json({ success: false, error: 'Client Admins cannot create global platform users' });
    }

    let assignedClients = await resolveClientIds(req.body.assignedClients);
    if (assignedClients === null) {
      return res.status(400).json({ success: false, error: 'assignedClients must be a list of existing client ids' });
    }

    if (isTenantAdmin(req.user)) {
      if (!assignedClients || assignedClients.length === 0) {
        assignedClients = req.user.assignedClients || [];
      } else {
        const outOfScope = assignedClients.some((id) => !callerClientIds.includes(id.toString()));
        if (outOfScope) {
          return res.status(403).json({ success: false, error: 'Cannot assign clients outside your workspace scope' });
        }
      }
    }

    const effectiveClients = GLOBAL_ROLES.includes(targetRole) ? [] : (assignedClients || []);
    const assignedServers = await resolveServerIds(req.body.assignedServers, effectiveClients);
    if (assignedServers === null) {
      return res.status(400).json({
        success: false,
        error: 'assignedServers must be existing server ids belonging to the assigned clients',
      });
    }
    const assignedSpaces = await resolveSpaceIds(req.body.assignedSpaces, effectiveClients);
    if (assignedSpaces === null) {
      return res.status(400).json({
        success: false,
        error: 'assignedSpaces must be existing storage bucket ids belonging to the assigned clients',
      });
    }

    const userExists = await User.findOne({ email: String(email || '').toLowerCase().trim() });
    if (userExists) {
      return res.status(400).json({ success: false, error: 'User with this email already exists' });
    }

    const sanitizeCustomPerms = (perms) => {
      if (!perms || typeof perms !== 'object') return {};
      const cleaned = { ...perms };
      if (isTenantAdmin(req.user)) delete cleaned.settings;
      return cleaned;
    };

    const user = await User.create({
      name,
      email,
      passwordHash: password,
      role: targetRole,
      assignedClients: effectiveClients,
      assignedServers: GLOBAL_ROLES.includes(targetRole) ? [] : (assignedServers || []),
      assignedSpaces: GLOBAL_ROLES.includes(targetRole) ? [] : (assignedSpaces || []),
      customPermissions: sanitizeCustomPerms(customPermissions),
    });

    const roleMatrix = await getAllRolePermissions();
    const enriched = user.toObject();
    enriched.effectivePermissions = getUserEffectivePermissions(user, roleMatrix);

    await logAudit({
      req,
      clientId: effectiveClients[0],
      action: 'USER_CREATED_BY_ADMIN',
      resourceType: 'User',
      resourceId: user._id,
      resourceName: user.name,
      status: 'Success',
      details: {
        role: user.role,
        email: user.email,
        assignedClients: user.assignedClients.map(String),
        assignedServers: (user.assignedServers || []).map(String),
        customPermissions: user.customPermissions,
        passwordUpdated,
      },
    });

    res.status(201).json({
      success: true,
      data: {
        id: user._id,
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        assignedClients: user.assignedClients,
        assignedServers: user.assignedServers,
        assignedSpaces: user.assignedSpaces,
        customPermissions: user.customPermissions,
        effectivePermissions: enriched.effectivePermissions,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Delete user within caller scope (Client Admin: own clients, non-global; Platform Admin: any non-self)
// @route   DELETE /api/users/:id
// @access  Private (Platform Admin, Client Admin)
const deleteUser = async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    if (String(req.params.id) === String(req.user._id)) {
      return res.status(400).json({ success: false, error: 'You cannot delete your own account' });
    }

    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    const callerClientIds = allowedClientIds(req.user);
    if (isTenantAdmin(req.user)) {
      const sharesClient = (user.assignedClients || []).some((id) => callerClientIds.includes(id.toString()));
      if (GLOBAL_ROLES.includes(user.role) || !sharesClient) {
        return res.status(404).json({ success: false, error: 'User not found' });
      }
    }

    const snapshot = {
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      clientId: user.assignedClients?.[0],
    };

    await user.deleteOne();

    await logAudit({
      req,
      clientId: snapshot.clientId,
      action: 'USER_DELETED',
      resourceType: 'User',
      resourceId: snapshot.id,
      resourceName: `${snapshot.name} (${snapshot.email})`,
      status: 'Success',
      details: { deletedRole: snapshot.role, deletedEmail: snapshot.email },
    });

    res.json({ success: true, message: `User '${snapshot.name}' deleted successfully` });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getUsers,
  updateUserRole,
  createUser,
  deleteUser,
};

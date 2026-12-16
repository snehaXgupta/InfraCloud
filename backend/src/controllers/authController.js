const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');
const User = require('../models/User');
const Client = require('../models/Client');
const Project = require('../models/Project');
const Environment = require('../models/Environment');
const { logAudit } = require('../services/auditService');
const { getAllRolePermissions, getUserEffectivePermissions } = require('../services/rolePermissionService');

const generateToken = (id) => {
  return jwt.sign(
    { id },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
};

// @desc    Auth user & get token
// @route   POST /api/auth/login
// @access  Public
const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        error: 'Please provide an email and password',
      });
    }

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        success: false,
        error: 'Database connection is currently unavailable. Please verify database configuration in your deployment.',
      });
    }

    const user = await User.findOne({ email }).select('+passwordHash');

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password credentials',
      });
    }

    const isMatch = await user.matchPassword(password);
    if (!isMatch) {
      await logAudit({
        req,
        user,
        action: 'AUTH_LOGIN_FAILED',
        resourceType: 'Auth',
        resourceName: email,
        status: 'Failed',
        details: { reason: 'Password mismatch' },
      });

      return res.status(401).json({
        success: false,
        error: 'Invalid email or password credentials',
      });
    }

    user.lastLogin = new Date();
    await user.save({ validateBeforeSave: false });

    await logAudit({
      req,
      user,
      action: 'AUTH_LOGIN_SUCCESS',
      resourceType: 'Auth',
      resourceName: user.email,
      status: 'Success',
      details: { role: user.role },
    });

    const token = generateToken(user._id);
    const roleMatrix = await getAllRolePermissions();
    const effectivePermissions = getUserEffectivePermissions(user, roleMatrix);

    res.json({
      success: true,
      token,
      user: {
        id: user._id,
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        avatar: user.avatar,
        assignedClients: user.assignedClients || [],
        assignedServers: user.assignedServers || [],
        lastLogin: user.lastLogin,
        customPermissions: user.customPermissions,
        effectivePermissions,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Register a new user
// @route   POST /api/auth/register
// @access  Public
const register = async (req, res, next) => {
  try {
    // Self-registration is allowed unless explicitly disabled via environment
    if (process.env.ALLOW_PUBLIC_REGISTRATION === 'false') {
      return res.status(403).json({
        success: false,
        error: 'Self-registration is currently disabled. Ask a Platform Admin for an account.',
      });
    }

    const { name, email, password, companyName, organizationName } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ success: false, error: 'Please provide your name' });
    }
    if (!password || password.length < 8) {
      return res.status(400).json({ success: false, error: 'Password must be at least 8 characters' });
    }

    if (mongoose.connection.readyState !== 1) {
      return res.status(503).json({
        success: false,
        error: 'Database connection is currently unavailable. Please verify database configuration in your deployment.',
      });
    }

    const userExists = await User.findOne({ email: String(email || '').toLowerCase().trim() });
    if (userExists) {
      return res.status(400).json({
        success: false,
        error: 'A user with this email address already exists',
      });
    }

    // SaaS self-registration always provisions an isolated Client workspace and assigns Client Admin.
    // Global roles (Platform Admin / Auditor) can never be self-assigned during public signup.
    const rawOrgName = String(companyName || organizationName || `${String(name).trim()}'s Workspace`).trim().slice(0, 80);
    let clientName = rawOrgName;
    if (await Client.exists({ name: clientName })) {
      clientName = `${rawOrgName} (${Date.now().toString(36).slice(-4)})`;
    }

    const client = await Client.create({
      name: clientName,
      description: `Self-service SaaS workspace for ${String(name).trim()}`,
      status: 'active',
      contactEmail: String(email).toLowerCase().trim(),
      tier: 'Startup',
    });

    const project = await Project.create({
      clientId: client._id,
      name: 'Default Project',
      description: 'Primary cloud infrastructure project',
      status: 'active',
      leadDevOps: String(name).trim(),
    });

    await Environment.create([
      { projectId: project._id, name: 'Production', type: 'Production', status: 'healthy' },
      { projectId: project._id, name: 'Staging', type: 'Staging', status: 'healthy' },
      { projectId: project._id, name: 'Development', type: 'Development', status: 'healthy' },
    ]);

    const user = await User.create({
      name: String(name).trim(),
      email: String(email).toLowerCase().trim(),
      passwordHash: password,
      role: 'Client Admin',
      assignedClients: [client._id],
      assignedServers: [],
    });

    await logAudit({
      req,
      user,
      clientId: client._id,
      action: 'AUTH_REGISTER',
      resourceType: 'User',
      resourceId: user._id,
      resourceName: user.name,
      status: 'Success',
      details: { email: user.email, role: user.role, clientId: client._id, clientName: client.name },
    });

    const token = generateToken(user._id);
    const roleMatrix = await getAllRolePermissions();
    const effectivePermissions = getUserEffectivePermissions(user, roleMatrix);

    res.status(201).json({
      success: true,
      token,
      user: {
        id: user._id,
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        assignedClients: user.assignedClients,
        assignedServers: user.assignedServers,
        customPermissions: user.customPermissions,
        effectivePermissions,
      },
      workspace: {
        clientId: client._id,
        clientName: client.name,
        projectId: project._id,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get current logged in user
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    const roleMatrix = await getAllRolePermissions();
    const userObj = user.toObject();
    userObj.effectivePermissions = getUserEffectivePermissions(user, roleMatrix);

    res.json({
      success: true,
      user: userObj,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update user profile
// @route   PUT /api/auth/profile
// @access  Private
const updateProfile = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);

    if (user) {
      user.name = req.body.name || user.name;
      if (req.body.password) {
        user.passwordHash = req.body.password;
      }
      const updatedUser = await user.save();

      await logAudit({
        req,
        user: updatedUser,
        action: 'USER_PROFILE_UPDATE',
        resourceType: 'User',
        resourceId: updatedUser._id,
        resourceName: updatedUser.name,
        status: 'Success',
      });

      res.json({
        success: true,
        user: {
          id: updatedUser._id,
          name: updatedUser.name,
          email: updatedUser.email,
          role: updatedUser.role,
        },
      });
    }
  } catch (error) {
    next(error);
  }
};

module.exports = { login, register, getMe, updateProfile };

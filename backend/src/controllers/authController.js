const mongoose = require('mongoose');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { JWT_SECRET, CLIENT_URL } = require('../config/env');
const User = require('../models/User');
const Client = require('../models/Client');
const Project = require('../models/Project');
const Environment = require('../models/Environment');
const { logAudit } = require('../services/auditService');
const { getAllRolePermissions, getUserEffectivePermissions } = require('../services/rolePermissionService');
const { validatePasswordStrength } = require('../middleware/security');
const { sendPasswordResetEmail } = require('../services/emailService');

const MAX_FAILED_LOGINS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

const generateToken = (id) => {
  return jwt.sign(
    { id },
    JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '1d' }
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

    const cleanEmail = String(email || '').toLowerCase().trim();
    const user = await User.findOne({ email: cleanEmail }).select('+passwordHash');

    if (!user) {
      return res.status(401).json({
        success: false,
        error: 'Invalid email or password credentials',
      });
    }

    if (user.lockUntil && user.lockUntil > new Date()) {
      const minsLeft = Math.ceil((user.lockUntil.getTime() - Date.now()) / 60000);
      return res.status(423).json({
        success: false,
        error: `Account temporarily locked due to too many failed logins. Try again in ${minsLeft} minute(s).`,
      });
    }

    if (user.status === 'suspended') {
      return res.status(403).json({
        success: false,
        error: 'Your account has been suspended. Contact your administrator.',
      });
    }

    const isMatch = await user.matchPassword(String(password));
    if (!isMatch) {
      user.failedLoginAttempts = (user.failedLoginAttempts || 0) + 1;
      if (user.failedLoginAttempts >= MAX_FAILED_LOGINS) {
        user.lockUntil = new Date(Date.now() + LOCK_DURATION_MS);
      }
      await user.save({ validateBeforeSave: false });

      await logAudit({
        req,
        user,
        action: user.lockUntil ? 'AUTH_LOGIN_LOCKED' : 'AUTH_LOGIN_FAILED',
        resourceType: 'Auth',
        resourceName: cleanEmail,
        status: 'Failed',
        details: { reason: 'Password mismatch', failedAttempts: user.failedLoginAttempts },
      });

      return res.status(401).json({
        success: false,
        error: 'Invalid email or password credentials',
      });
    }

    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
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
    const pwdErr = validatePasswordStrength(password);
    if (pwdErr) {
      return res.status(400).json({ success: false, error: pwdErr });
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
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }

    if (req.body.name && String(req.body.name).trim()) {
      user.name = String(req.body.name).trim();
    }
    let passwordUpdated = false;
    if (req.body.password) {
      if (!req.body.currentPassword) {
        return res.status(400).json({ success: false, error: 'Please enter your current password to set a new password' });
      }
      const validCurrent = await user.matchPassword(String(req.body.currentPassword));
      if (!validCurrent) {
        return res.status(401).json({ success: false, error: 'Current password is incorrect' });
      }
      const pwdErr = validatePasswordStrength(req.body.password);
      if (pwdErr) {
        return res.status(400).json({ success: false, error: pwdErr });
      }
      user.passwordHash = req.body.password;
      user.passwordChangedAt = new Date();
      passwordUpdated = true;
    }

    const updatedUser = await user.save();

    await logAudit({
      req,
      user: updatedUser,
      action: passwordUpdated ? 'USER_PASSWORD_CHANGED' : 'USER_PROFILE_UPDATE',
      resourceType: 'User',
      resourceId: updatedUser._id,
      resourceName: updatedUser.name,
      status: 'Success',
    });

    res.json({
      success: true,
      ...(passwordUpdated ? { token: generateToken(updatedUser._id) } : {}),
      user: {
        id: updatedUser._id,
        name: updatedUser.name,
        email: updatedUser.email,
        role: updatedUser.role,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Sign out all other devices by invalidating older JWTs
// @route   POST /api/auth/logout-all
// @access  Private
const logoutAllSessions = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    user.passwordChangedAt = new Date();
    await user.save({ validateBeforeSave: false });

    await logAudit({
      req,
      user,
      action: 'AUTH_SESSIONS_REVOKED',
      resourceType: 'Auth',
      resourceName: user.email,
      status: 'Success',
    });

    res.json({
      success: true,
      token: generateToken(user._id),
      message: 'All other active sessions have been signed out',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Request password reset link
// @route   POST /api/auth/forgot-password
// @access  Public
const forgotPassword = async (req, res, next) => {
  try {
    const cleanEmail = String(req.body.email || '').toLowerCase().trim();
    const user = cleanEmail ? await User.findOne({ email: cleanEmail }) : null;

    if (user && user.status !== 'suspended') {
      const rawToken = crypto.randomBytes(32).toString('hex');
      user.resetPasswordToken = crypto.createHash('sha256').update(rawToken).digest('hex');
      user.resetPasswordExpires = new Date(Date.now() + 15 * 60 * 1000);
      await user.save({ validateBeforeSave: false });

      const baseUrl = String(CLIENT_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/$/, '');
      const resetUrl = `${baseUrl}/login?resetToken=${rawToken}`;
      await sendPasswordResetEmail({ to: user.email, name: user.name, resetUrl });

      await logAudit({
        req,
        user,
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        resourceType: 'Auth',
        resourceName: user.email,
        status: 'Success',
      });
    }

    // Generic response prevents account enumeration
    res.json({
      success: true,
      message: 'If an active account exists for that email, a password reset link has been dispatched.',
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Complete password reset with token
// @route   POST /api/auth/reset-password
// @access  Public
const resetPassword = async (req, res, next) => {
  try {
    const { token, password } = req.body;
    if (!token || !String(token).trim()) {
      return res.status(400).json({ success: false, error: 'Reset token is required' });
    }
    const pwdErr = validatePasswordStrength(password);
    if (pwdErr) {
      return res.status(400).json({ success: false, error: pwdErr });
    }

    const tokenHash = crypto.createHash('sha256').update(String(token).trim()).digest('hex');
    const user = await User.findOne({
      resetPasswordToken: tokenHash,
      resetPasswordExpires: { $gt: new Date() },
    }).select('+resetPasswordToken +resetPasswordExpires');

    if (!user) {
      return res.status(400).json({ success: false, error: 'Reset token is invalid or has expired' });
    }

    user.passwordHash = password;
    user.passwordChangedAt = new Date();
    user.failedLoginAttempts = 0;
    user.lockUntil = undefined;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    await user.save();

    await logAudit({
      req,
      user,
      action: 'AUTH_PASSWORD_RESET_COMPLETED',
      resourceType: 'Auth',
      resourceName: user.email,
      status: 'Success',
    });

    res.json({ success: true, message: 'Password updated successfully. You can now sign in.' });
  } catch (error) {
    next(error);
  }
};

module.exports = { login, register, getMe, updateProfile, logoutAllSessions, forgotPassword, resetPassword };

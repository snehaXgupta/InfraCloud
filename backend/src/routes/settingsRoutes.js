const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const { protect, authorize, ROLES: R } = require('../middleware/auth');
const { getEmailMute, setEmailMute } = require('../services/notificationSettings');
const { logAudit } = require('../services/auditService');
const { getAllRolePermissions, updateRolePermissions } = require('../services/rolePermissionService');
const { GLOBAL_ROLES, clientFilter, canAccessClient } = require('../middleware/scope');
const { AlertRule, DEFAULT_ALERT_RULES } = require('../models/AlertRule');
const Project = require('../models/Project');
const { invalidateRuleCache } = require('../services/thresholdAlerts');
const { pickFields } = require('../middleware/security');

router.use(protect);

/**
 * @desc    Alert email mute status
 * @route   GET /api/settings/notifications
 * @access  Private
 */
router.get('/notifications', async (req, res, next) => {
  try {
    res.json({ success: true, data: { emailMute: await getEmailMute() } });
  } catch (err) {
    next(err);
  }
});

/**
 * @desc    Mute / unmute alert emails. Alerts are still recorded while muted.
 * @route   PUT /api/settings/notifications  { muted: boolean, minutes?: number }  (no minutes = until unmuted)
 * @access  Platform Admin
 */
router.put('/notifications', authorize(R.ADMIN), async (req, res, next) => {
  try {
    const { muted, minutes } = req.body;
    if (typeof muted !== 'boolean') {
      return res.status(400).json({ success: false, error: 'muted must be true or false' });
    }
    if (minutes != null && !(Number.isInteger(minutes) && minutes > 0 && minutes <= 60 * 24 * 30)) {
      return res.status(400).json({ success: false, error: 'minutes must be a whole number between 1 and 43200' });
    }

    const emailMute = await setEmailMute({ muted, minutes }, req.user);
    await logAudit({
      req,
      action: muted ? 'ALERT_EMAILS_MUTED' : 'ALERT_EMAILS_UNMUTED',
      resourceType: 'System',
      resourceName: 'Alert email notifications',
      details: { until: emailMute.until },
    });

    res.json({ success: true, data: { emailMute } });
  } catch (err) {
    next(err);
  }
});

/**
 * @desc    Get role permissions matrix
 * @route   GET /api/settings/roles
 * @access  Private
 */
router.get('/roles', async (req, res, next) => {
  try {
    const roles = await getAllRolePermissions();
    if (req.user?.role !== R.ADMIN) {
      const scopedRoles = Object.fromEntries(
        Object.entries(roles).filter(([roleName]) => !GLOBAL_ROLES.includes(roleName))
      );
      return res.json({ success: true, data: scopedRoles });
    }
    res.json({ success: true, data: roles });
  } catch (err) {
    next(err);
  }
});

/**
 * @desc    Update role permissions (single role or entire matrix)
 * @route   PUT /api/settings/roles
 * @access  Platform Admin
 */
router.put('/roles', authorize(R.ADMIN), async (req, res, next) => {
  try {
    const { role, permissions, matrix } = req.body;

    if (matrix && typeof matrix === 'object') {
      for (const [r, perms] of Object.entries(matrix)) {
        await updateRolePermissions(r, perms);
      }
      await logAudit({
        req,
        action: 'ROLE_PERMISSIONS_MATRIX_UPDATED',
        resourceType: 'RBAC',
        resourceName: 'Role Permissions Matrix',
        status: 'Success',
        details: { updatedRoles: Object.keys(matrix) },
      });
    } else if (role && permissions) {
      await updateRolePermissions(role, permissions);
      await logAudit({
        req,
        action: 'ROLE_PERMISSIONS_UPDATED',
        resourceType: 'RBAC',
        resourceName: `Role: ${role}`,
        status: 'Success',
        details: { role, permissions },
      });
    } else {
      return res.status(400).json({ success: false, error: 'Provide either { role, permissions } or { matrix }' });
    }

    const updated = await getAllRolePermissions();
    res.json({ success: true, data: updated, message: 'Role permissions saved successfully' });
  } catch (err) {
    next(err);
  }
});

const ALLOWED_RULE_FIELDS = Object.keys(DEFAULT_ALERT_RULES);

/**
 * @desc    Get global or per-project alert threshold rules
 * @route   GET /api/settings/alert-rules?projectId=
 * @access  Private
 */
router.get('/alert-rules', async (req, res, next) => {
  try {
    const { projectId } = req.query;
    const projects = await Project.find(clientFilter(req)).select('name clientId').sort({ name: 1 }).lean();
    const globalDoc = await AlertRule.findOne({ scope: 'global' }).lean();
    let projectDoc = null;
    if (projectId && mongoose.isValidObjectId(projectId)) {
      const p = await Project.findById(projectId).select('clientId name').lean();
      if (p && canAccessClient(req.user, p.clientId)) {
        projectDoc = await AlertRule.findOne({ scope: 'project', projectId }).lean();
      }
    }
    res.json({
      success: true,
      data: {
        rule: { ...DEFAULT_ALERT_RULES, ...(globalDoc || {}), ...(projectDoc || {}), scope: projectDoc ? 'project' : 'global', hasOverride: Boolean(projectDoc) },
        globalRule: { ...DEFAULT_ALERT_RULES, ...(globalDoc || {}) },
        defaults: DEFAULT_ALERT_RULES,
        projects,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * @desc    Create/update global or per-project alert threshold rules
 * @route   PUT /api/settings/alert-rules
 * @access  Platform Admin, DevOps, Project Admin, Client Admin
 */
router.put('/alert-rules', authorize(R.ADMIN, R.DEVOPS, R.PROJECT_ADMIN, R.CLIENT_ADMIN), async (req, res, next) => {
  try {
    const { projectId, resetToGlobal } = req.body;
    const isProject = Boolean(projectId);

    if (!isProject && ![R.ADMIN, R.DEVOPS].includes(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Only Platform Admin or DevOps can edit global default rules' });
    }

    let project = null;
    if (isProject) {
      if (!mongoose.isValidObjectId(projectId)) {
        return res.status(400).json({ success: false, error: 'Invalid projectId' });
      }
      project = await Project.findById(projectId).lean();
      if (!project || !canAccessClient(req.user, project.clientId)) {
        return res.status(404).json({ success: false, error: 'Project not found' });
      }
      if (resetToGlobal) {
        await AlertRule.deleteOne({ scope: 'project', projectId });
        invalidateRuleCache();
        return res.json({ success: true, message: `Project '${project.name}' reset to global defaults` });
      }
    }

    const clean = pickFields(req.body, ALLOWED_RULE_FIELDS);
    const saved = await AlertRule.findOneAndUpdate(
      { scope: isProject ? 'project' : 'global', projectId: isProject ? projectId : null },
      {
        $set: {
          ...clean,
          scope: isProject ? 'project' : 'global',
          projectId: isProject ? projectId : null,
          clientId: project?.clientId || null,
          updatedBy: req.user._id,
        },
      },
      { new: true, upsert: true, runValidators: true }
    );

    invalidateRuleCache();

    await logAudit({
      req,
      clientId: project?.clientId,
      action: 'ALERT_RULES_UPDATED',
      resourceType: 'System',
      resourceName: project ? `Alert Rules · ${project.name}` : 'Global Alert Rules',
      status: 'Success',
      details: clean,
    });

    res.json({ success: true, data: saved, message: 'Alert threshold rules saved' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

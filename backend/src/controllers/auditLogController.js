const AuditLog = require('../models/AuditLog');
const { clientFilter } = require('../middleware/scope');
const { escapeRegex } = require('../middleware/security');

// @desc    Get audit logs (global for Admin/Auditor; client-scoped for Client Admin)
// @route   GET /api/audit-logs
// @access  Private
const getAuditLogs = async (req, res, next) => {
  try {
    const { resourceType, status, search, limit = 50 } = req.query;
    const query = { ...clientFilter(req) };

    if (resourceType && resourceType !== 'all') query.resourceType = resourceType;
    if (status && status !== 'all') query.status = status;

    if (search) {
      const rx = escapeRegex(search);
      query.$or = [
        { action: { $regex: rx, $options: 'i' } },
        { userName: { $regex: rx, $options: 'i' } },
        { userEmail: { $regex: rx, $options: 'i' } },
        { resourceName: { $regex: rx, $options: 'i' } },
        { ipAddress: { $regex: rx, $options: 'i' } },
      ];
    }

    const parsedLimit = Math.min(500, Math.max(1, parseInt(limit, 10) || 50));
    const logs = await AuditLog.find(query)
      .sort({ createdAt: -1 })
      .limit(parsedLimit);

    res.json({
      success: true,
      count: logs.length,
      data: logs,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { getAuditLogs };

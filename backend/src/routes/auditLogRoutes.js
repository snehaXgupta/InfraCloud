const express = require('express');
const router = express.Router();
const { getAuditLogs } = require('../controllers/auditLogController');
const { protect, authorize, ROLES: R } = require('../middleware/auth');

router.use(protect);
// Global roles see all logs; Client Admins see logs tagged to their own clients.
router.use(authorize(R.ADMIN, R.AUDITOR, R.CLIENT_ADMIN));

router.get('/', getAuditLogs);

module.exports = router;

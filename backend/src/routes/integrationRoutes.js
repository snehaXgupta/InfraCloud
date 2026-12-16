const express = require('express');
const router = express.Router();
const c = require('../controllers/integrationController');
const { protect, authorize, ROLES: R } = require('../middleware/auth');

router.use(protect);
// Provider accounts hold client API keys: Platform Admin, Client Admin (own workspace), and DevOps
router.use(authorize(R.ADMIN, R.DEVOPS, R.CLIENT_ADMIN));

router.get('/', c.listIntegrations);
router.post('/', authorize(R.ADMIN, R.CLIENT_ADMIN), c.createIntegration);
router.post('/:id/test', c.testIntegration);
router.get('/:id/instances', c.listInstances);
router.post('/:id/link', authorize(R.ADMIN, R.CLIENT_ADMIN), c.linkServers);
router.post('/:id/sync-plans', authorize(R.ADMIN, R.CLIENT_ADMIN), c.syncIntegrationPlans);
router.delete('/:id', authorize(R.ADMIN, R.CLIENT_ADMIN), c.deleteIntegration);

module.exports = router;

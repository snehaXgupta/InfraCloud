const express = require('express');
const router = express.Router();
const {
  listSshKeys,
  createSshKey,
  attachSshKeyToServer,
  deleteSshKey,
} = require('../controllers/sshKeyController');
const { protect, authorize, ROLES: R } = require('../middleware/auth');
const { requireScope } = require('../middleware/scope');

router.use(protect);

const KEY_MANAGERS = [R.ADMIN, R.DEVOPS, R.PROJECT_ADMIN, R.CLIENT_ADMIN];
const bodyClient = requireScope('client', (req) => req.body.clientId);

router.route('/')
  .get(listSshKeys)
  .post(authorize(...KEY_MANAGERS), bodyClient, createSshKey);

router.use('/:id', requireScope('sshKey'));
router.post('/:id/attach', authorize(...KEY_MANAGERS), attachSshKeyToServer);
router.delete('/:id', authorize(...KEY_MANAGERS), deleteSshKey);

module.exports = router;

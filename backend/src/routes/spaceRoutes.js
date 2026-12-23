const express = require('express');
const router = express.Router();
const {
  listSpaces,
  createSpace,
  getSpaceById,
  updateSpace,
  deleteSpace,
  uploadBlob,
  uploadBinaryBlob,
  updateBlob,
  deleteBlob,
  presignBlob,
  downloadBlob,
} = require('../controllers/spaceController');
const { protect, authorize, ROLES: R } = require('../middleware/auth');
const { requireScope } = require('../middleware/scope');

// Public/signed blob download endpoint (validated via HMAC signature or public-read ACL)
router.get('/:id/blobs/download', downloadBlob);

router.use(protect);

const SPACE_MANAGERS = [R.ADMIN, R.DEVOPS, R.PROJECT_ADMIN, R.CLIENT_ADMIN];
const bodyClient = requireScope('client', (req) => req.body.clientId);

router.route('/')
  .get(listSpaces)
  .post(authorize(...SPACE_MANAGERS), bodyClient, createSpace);

router.use('/:id', requireScope('space'));

router.route('/:id')
  .get(getSpaceById)
  .patch(authorize(...SPACE_MANAGERS), updateSpace)
  .delete(authorize(R.ADMIN, R.DEVOPS, R.CLIENT_ADMIN), deleteSpace);

router.post('/:id/blobs', authorize(...SPACE_MANAGERS), uploadBlob);
router.post('/:id/blobs/upload', authorize(...SPACE_MANAGERS), express.raw({ type: () => true, limit: '50mb' }), uploadBinaryBlob);
router.patch('/:id/blobs', authorize(...SPACE_MANAGERS), updateBlob);
router.delete('/:id/blobs', authorize(...SPACE_MANAGERS), deleteBlob);
router.post('/:id/blobs/presign', presignBlob);

module.exports = router;

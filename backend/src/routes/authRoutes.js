const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { login, register, getMe, updateProfile, logoutAllSessions, forgotPassword, resetPassword } = require('../controllers/authController');
const { protect } = require('../middleware/auth');

const resetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
});

router.post('/login', login);
router.post('/register', register);
router.post('/forgot-password', resetLimiter, forgotPassword);
router.post('/reset-password', resetLimiter, resetPassword);
router.get('/me', protect, getMe);
router.put('/profile', protect, updateProfile);
router.post('/logout-all', protect, logoutAllSessions);

module.exports = router;

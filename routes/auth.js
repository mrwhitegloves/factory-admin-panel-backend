const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');

// Closed on purpose: it let anyone on the internet make an Admin account. Admins still add users
// on the Users screen. To open it again, uncomment the next line.
// router.post('/register', authController.register);
router.post('/login', authController.login);
router.post('/gate', authController.gate); // sign-in through the CRM login
router.post('/logout', authController.logout);
router.get('/me', authController.getMe);

module.exports = router;
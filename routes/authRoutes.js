import express from 'express';
import passport from 'passport';
import { AUTH_ERRORS } from '../utils/errorConstants.js';

const router = express.Router();

router.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'], session: false }));

// Google OAuth Callback
router.get('/auth/google/callback', (req, res, next) => {
  passport.authenticate('google', { session: false }, (err, user, info) => {
    if (err || !user) {
      const errorMsg = info?.message || AUTH_ERRORS.GOOGLE_SIGNIN_FAILED;
      return res.render('user/login', { error: errorMsg, message: null });
    }

    // Store user in session using the exact same structure as normal login
    req.session.userId = user._id;
    req.session.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role
    };

    req.session.save(() => {
      res.redirect('/');
    });
  })(req, res, next);
});

export default router;
import express from 'express';
import passport from 'passport';

const router = express.Router();

// Start Google OAuth
router.get('/auth/google', passport.authenticate('google', { scope: ['profile', 'email'], session: false }));

// Google OAuth Callback
router.get('/auth/google/callback', (req, res, next) => {
  passport.authenticate('google', { session: false }, (err, user, info) => {
    if (err || !user) {
      const errorMsg = info?.message || 'Google sign-in failed. Please try again.';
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
// config/passport.js
import passport from 'passport';
import { Strategy as GoogleStrategy } from 'passport-google-oauth20';
import User from '../models/User.js';

passport.use(
  new GoogleStrategy(
    {
      clientID: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      callbackURL: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:3000/auth/google/callback'
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        const email = profile.emails?.[0]?.value.toLowerCase() || null;
        if (!email) return done(null, false, { message: 'No email returned from Google.' });

        let user = await User.findOne({ $or: [{ googleId: profile.id }, { email }] });

        if (user) {
          if (user.role === 'admin') {
            return done(null, false, { message: 'Please use the Admin Portal to sign in.' });
          }
          if (user.isBlocked) {
            return done(null, false, { message: 'Your account has been blocked by the administrator.' });
          }
          if (!user.googleId) {
            user.googleId = profile.id;
            await user.save();
          }
          return done(null, user);
        }

        const newUser = await User.create({
          name: profile.displayName || email.split('@')[0],
          email,
          googleId: profile.id,
          role: 'user',
          isBlocked: false,
          profileImage: profile.photos?.[0]?.value || '/images/default-avatar.png'
        });

        return done(null, newUser);
      } catch (err) {
        return done(err, null);
      }
    }
  )
);

export default passport;
import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import session from 'express-session';
import connectDB from './config/db.js';
import passport from './config/passport.js';
import Cart from './models/Cart.js';
import userRoutes from './routes/userRoutes.js';
import authRoutes from './routes/authRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import { notFoundHandler, errorHandler } from './middlewares/errorMiddleware.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
connectDB();

// Setup EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Body & Static Middleware
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    const wantsJson =
      req.xhr ||
      (req.headers.accept && req.headers.accept.includes('application/json')) ||
      req.headers['x-requested-with'] === 'XMLHttpRequest';

    if (wantsJson) {
      return res.status(400).json({ success: false, message: 'Invalid JSON request payload.' });
    }
    req.session && (req.session.errorMessage = 'Invalid request payload.');
    return res.status(400).redirect('back');
  }
  return next(err);
});
app.use(express.static(path.join(__dirname, 'public')));

// Session Middleware
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 1000 * 60 * 60 * 24 // 24 hours
    }
  })
);

// Prevent browser caching of authenticated pages after logout
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  next();
});

// One-time Session Flash Messages
app.use((req, res, next) => {
  res.locals.successMessage = req.session.successMessage || null;
  res.locals.errorMessage = req.session.errorMessage || null;
  delete req.session.successMessage;
  delete req.session.errorMessage;
  next();
});

// Global user & cartCount for all EJS views (must run BEFORE routes)
app.use(async (req, res, next) => {
  res.locals.user = req.session?.user || null;
  try {
    const userId = req.session?.user?.id || req.session?.user?._id;
    if (userId) {
      const cartDoc = await Cart.findOne({ userId }).lean();
      res.locals.cartCount = (cartDoc?.items || []).reduce(
        (sum, item) => sum + (Number(item.quantity) || 1),
        0
      );
    } else {
      res.locals.cartCount = 0;
    }
  } catch (err) {
    res.locals.cartCount = 0;
  }
  next();
});

app.use(passport.initialize());

// Connect Routes
app.use('/', userRoutes);
app.use('/', authRoutes);
app.use('/admin', adminRoutes);

// Error Handling Middlewares (Must be after all routes)
app.use(notFoundHandler);
app.use(errorHandler);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
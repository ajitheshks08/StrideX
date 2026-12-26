import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import session from 'express-session';
import methodOverride from 'method-override';
import connectDB from './config/db.js';
import passport from './config/passport.js';
import Cart from './models/Cart.js';
import userRoutes from './routes/userRoutes.js';
import authRoutes from './routes/authRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import { notFoundHandler, errorHandler } from './middlewares/errorMiddleware.js';
import { COMMON_ERRORS, HTTP_STATUS } from './utils/errorConstants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SESSION_MAX_AGE_MS = 1000 * 60 * 60 * 24; // 24 hours
const DEFAULT_PORT = 3000;

const app = express();
connectDB();

// Setup EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Static files FIRST (so 404/500 always get CSS)
app.use(express.static(path.join(__dirname, 'public')));

// Body parsers, method override & malformed JSON guard
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === HTTP_STATUS.BAD_REQUEST && 'body' in err) {
    const wantsJson =
      req.xhr ||
      (req.headers.accept && req.headers.accept.includes('application/json')) ||
      req.headers['x-requested-with'] === 'XMLHttpRequest';

    if (wantsJson) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json({
        success: false,
        message: COMMON_ERRORS.INVALID_JSON_PAYLOAD
      });
    }
    if (req.session) {
      req.session.errorMessage = COMMON_ERRORS.INVALID_REQUEST_PAYLOAD;
    }
    const fallbackUrl = req.get('Referer') || '/';
    return res.status(HTTP_STATUS.BAD_REQUEST).redirect(fallbackUrl);
  }
  return next(err);
});

// Session Middleware
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: SESSION_MAX_AGE_MS
    }
  })
);

// Prevent browser caching of authenticated pages after logout
app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  next();
});

// One-time Session Flash Messages (MUST run after session())
app.use((req, res, next) => {
  res.locals.successMessage = req.session?.successMessage || null;
  res.locals.errorMessage = req.session?.errorMessage || null;
  if (req.session) {
    delete req.session.successMessage;
    delete req.session.errorMessage;
  }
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

const PORT = process.env.PORT || DEFAULT_PORT;
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
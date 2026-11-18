import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import session from 'express-session';
import connectDB from './config/db.js';
import passport from './config/passport.js';
import userRoutes from './routes/userRoutes.js';
import authRoutes from './routes/authRoutes.js';
import adminRoutes from './routes/adminRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// 1. Connect to MongoDB
connectDB();

// 2. Setup EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// 3. Middleware
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 4. Session Configuration
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 24 }
  })
);

app.use(passport.initialize());

// 5. Connect Routes
app.use('/', userRoutes);
app.use('/', authRoutes);
app.use('/admin', adminRoutes);

// 6. Catch 404
// Catch-All 404 Handler (Handles ALL unmatched URLs)
app.use((req, res) => {
  if (req.headers.accept && req.headers.accept.includes('application/json')) {
    return res.status(404).json({
      success: false,
      message: 'Page not found.'
    });
  }

  const isAdminRoute = req.originalUrl.startsWith('/admin');

  res.status(404).render('404', {
    title: 'Page Not Found',
    message: `We couldn't find "${req.originalUrl}" on StrideX.`,
    backUrl: isAdminRoute ? '/admin/users' : '/',
    backLabel: isAdminRoute ? 'BACK TO ADMIN PORTAL →' : 'RETURN TO STRIDEX HOME →'
  });
});

// 7. Global Error Handler
app.use((err, req, res, next) => {
  console.error('Server Error:', err.message);
  res.status(err.status || 500).send(
    `<h3>Something went wrong!</h3><p>${err.message}</p><a href="javascript:history.back()">Go Back</a>`
  );
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
import rateLimit from 'express-rate-limit';

export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, 
  max: 10,                  
  handler: (req, res) => {
    // Render a clean message instead of raw JSON text
    res.status(429).send(
      '<h3>Too many attempts!</h3><p>Please wait 15 minutes before trying again.</p><a href="/">Go Home</a>'
    );
  }
});


export const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, 
  max: 5,                   
  handler: (req, res) => {
    res.status(429).send(
      '<h3>Too many OTP requests!</h3><p>Please wait 10 minutes before requesting another code.</p><a href="/">Go Home</a>'
    );
  }
});
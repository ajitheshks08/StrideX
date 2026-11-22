import nodemailer from 'nodemailer';
// Setup Nodemailer transporter using Gmail
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS
  }
});

// Reusable function to send any email
const sendEmail = async (to, subject, htmlContent) => {
  await transporter.sendMail({
    from: `"StrideX Footwear" <${process.env.EMAIL_USER}>`,
    to,
    subject,
    html: htmlContent
  });
};

export default sendEmail;
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const crypto = require('crypto');

exports.register = async (req, res, next) => {
    const { name, email, password, role = 'Admin' } = req.body;  // Default role to Admin; adjust as needed

  try {
    // Check if user exists
    let user = await User.findOne({ email });
    if (user) {
      return res.status(400).json({ message: 'User already exists' });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    // Create user
    user = new User({
      user_id: crypto.randomUUID(),
      name,
      email,
      password: hashedPassword,
      role,
    });

    await user.save();

    // Optional: Auto-login after register (generate token)
    const token = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    // Save token in user document
    user.token = token;
    await user.save();

    res.cookie('jwt', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });

    res.status(201).json({
      message: 'User registered successfully',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('Register error:', err);
    next(err);
  }
}

exports.login = async (req, res, next) => {
  const { email, password } = req.body;

  try {
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { id: user._id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: '30d' } // 30 days
    );

    // Update token in DB
    user.token = token;
    await user.save();

    // Set HttpOnly cookie
    res.cookie('jwt', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production', // true in production (HTTPS)
      sameSite: 'strict',
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days in ms
    });

    res.json({
      message: 'Logged in successfully',
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    next(err);
  }
};

// Sign-in through the CRM login (CRM -> Links). The visitor has already passed the CRM login page;
// the CRM is asked whether that pass is good, and then the visitor works as the demo account.
// Many people can use it at the same time: this token is not stored on the user.
const CRM_GATE_URL =
  process.env.CRM_GATE_URL || 'https://crm-api.engenx.in/api/public/link-gate/plant-traceability';

exports.gate = async (req, res, next) => {
  let answer;
  try {
    const pass = req.body?.token;
    answer = await fetch(`${CRM_GATE_URL}/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: typeof pass === 'string' ? pass : null }),
      signal: AbortSignal.timeout(15000),
    });
  } catch (err) {
    console.error('CRM login check failed:', err.message);
    return res.status(503).json({ message: 'The login could not be checked. Please try again.' });
  }
  if (answer.status === 401) return res.status(401).json({ message: 'Please sign in' });
  if (!answer.ok) {
    return res.status(503).json({ message: 'The login could not be checked. Please try again.' });
  }

  try {
    // The demo account: DEMO_USER_EMAIL when it is set, otherwise the oldest Admin.
    const user = process.env.DEMO_USER_EMAIL
      ? await User.findOne({ email: process.env.DEMO_USER_EMAIL })
      : await User.findOne({ role: 'Admin' }).sort({ _id: 1 });
    if (!user) return res.status(503).json({ message: 'The demo account is missing.' });

    const token = jwt.sign({ id: user._id, role: user.role, gate: true }, process.env.JWT_SECRET, {
      expiresIn: '1d',
    });
    res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    next(err);
  }
};

exports.logout = (req, res) => {
  res.clearCookie('jwt');
  res.json({ message: 'Logged out successfully' });
};

exports.getMe = async (req, res, next) => {
    const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'No token provided' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Optional: also check if this token matches the one stored in DB
    const user = await User.findById(decoded.id);
    // A token from the CRM login (gate) is not stored on the user.
    if (!user || (!decoded.gate && user.token !== token)) {
      return res.status(401).json({ message: 'Invalid or expired token' });
    }

    res.json({
      id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
    });
  } catch (err) {
    res.status(401).json({ message: 'Invalid token' });
  }
};
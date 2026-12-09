
import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { requireAuth, cookieOptions } from "../middleware/auth.js";

const router = express.Router();

const COOKIE_NAME = "documind_session";

// Validate authentication configuration
function checkAuthConfig(res) {
    if (!process.env.JWT_SECRET) {
        res.status(500).json({
            ok: false,
            error: "Authentication is not configured. Please configure JWT_SECRET in backend/.env."
        });
        return false;
    }

    return true;
}

// REGISTER
router.post("/register", async (req, res) => {
    try {
        if (!checkAuthConfig(res)) return;

        const { name, email, password } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({
                ok: false,
                error: "Name, email and password are required."
            });
        }

        const normalizedEmail = String(email).trim().toLowerCase();

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            return res.status(400).json({
                ok: false,
                error: "Please enter a valid email address."
            });
        }

        if (String(password).length < 8) {
            return res.status(400).json({
                ok: false,
                error: "Password must contain at least 8 characters."
            });
        }

        if (String(name).trim().length < 2) {
            return res.status(400).json({
                ok: false,
                error: "Please enter your full name."
            });
        }

        const existingUser = await User.findOne({
            email: normalizedEmail
        });

        if (existingUser) {
            return res.status(409).json({
                ok: false,
                error: "An account with this email already exists."
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const user = await User.create({
            name: String(name).trim(),
            email: normalizedEmail,
            password: hashedPassword
        });

        const token = jwt.sign(
            { sub: user._id.toString() },
            process.env.JWT_SECRET,
            {
                algorithm: "HS256",
                expiresIn: process.env.JWT_EXPIRES_IN || "1d"
            }
        );

        res.cookie(COOKIE_NAME, token, cookieOptions());

        return res.status(201).json({
            ok: true,
            message: "Registration successful.",
            user: {
                id: user._id,
                name: user.name,
                email: user.email
            }
        });

    } catch (error) {
        console.error("Registration error:", error);

        if (error.code === 11000) {
            return res.status(409).json({
                ok: false,
                error: "An account with this email already exists."
            });
        }

        return res.status(500).json({
            ok: false,
            error: "Registration failed. Please try again."
        });
    }
});


// LOGIN
router.post("/login", async (req, res) => {
    try {
        if (!checkAuthConfig(res)) return;

        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                ok: false,
                error: "Email and password are required."
            });
        }

        const normalizedEmail = String(email).trim().toLowerCase();

        const user = await User.findOne({
            email: normalizedEmail
        }).select("+password");

        if (!user) {
            return res.status(401).json({
                ok: false,
                error: "Invalid email or password."
            });
        }

        const passwordMatch = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordMatch) {
            return res.status(401).json({
                ok: false,
                error: "Invalid email or password."
            });
        }

        const token = jwt.sign(
            { sub: user._id.toString() },
            process.env.JWT_SECRET,
            {
                algorithm: "HS256",
                expiresIn: process.env.JWT_EXPIRES_IN || "1d"
            }
        );

        res.cookie(COOKIE_NAME, token, cookieOptions());

        return res.status(200).json({
            ok: true,
            message: "Login successful.",
            user: {
                id: user._id,
                name: user.name,
                email: user.email
            }
        });

    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            ok: false,
            error: "Login failed. Please try again."
        });
    }
});


// GET CURRENT USER
router.get("/me", requireAuth, (req, res) => {
    return res.status(200).json({
        ok: true,
        user: {
            id: req.user._id,
            name: req.user.name,
            email: req.user.email
        }
    });
});


// LOGOUT
router.post("/logout", (req, res) => {
    res.clearCookie(COOKIE_NAME, cookieOptions());

    return res.status(200).json({
        ok: true,
        message: "Logged out successfully."
    });
});

export default router;

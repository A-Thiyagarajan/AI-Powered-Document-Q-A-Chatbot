
import jwt from 'jsonwebtoken';
import User from '../models/User.js';

export const cookieOptions = () => ({
    httpOnly: true,

    secure: String(process.env.COOKIE_SECURE || 'false') === 'true',

    sameSite: process.env.COOKIE_SAME_SITE || 'lax',

    path: '/api'
});

export async function requireAuth(req, res, next) {
    try {
        const token = req.cookies?.documind_session;

        if (!token) {
            return res.status(401).json({
                error: 'Please sign in to continue.'
            });
        }

        const secret = process.env.JWT_SECRET;

        if (!secret || secret.length < 32) {
            return res.status(503).json({
                error: 'Authentication is not configured securely.'
            });
        }

        const payload = jwt.verify(
            token,
            secret,
            {
                algorithms: ['HS256']
            }
        );

        if (!payload.sub) {
            return res.status(401).json({
                error: 'Invalid login session. Please sign in again.'
            });
        }

        const user = await User.findById(payload.sub)
            .select('_id name email +sessionVersion');

        if (!user) {
            return res.status(401).json({
                error: 'Session is no longer valid. Please sign in again.'
            });
        }

        if ((payload.ver ?? 0) !== user.sessionVersion) {
            return res.status(401).json({
                error: 'Session is no longer valid. Please sign in again.'
            });
        }

        req.user = user;

        next();

    } catch (error) {
        console.error('Authentication error:', error.message);

        return res.status(401).json({
            error: 'Your session has expired. Please sign in again.'
        });
    }
}

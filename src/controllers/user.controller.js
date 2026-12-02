import * as userService from '../services/user.service.js';
import { changePasswordSchema, updateProfileSchema } from '../validators/auth.validator.js';

export async function getMe(req, res, next) {
  try {
    const user = await userService.getUserProfile(req.user.id);
    return res.status(200).json({
      success: true,
      data: { user },
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateMe(req, res, next) {
  try {
    const data = updateProfileSchema.parse(req.body);
    const user = await userService.updateUserProfile(req.user.id, data);
    return res.status(200).json({
      success: true,
      data: { user },
    });
  } catch (err) {
    return next(err);
  }
}

export async function changePassword(req, res, next) {
  try {
    const data = changePasswordSchema.parse(req.body);
    await userService.changeUserPassword(req.user.id, data);
    return res.status(200).json({
      success: true,
      message: 'Password updated successfully. Please log in again on other devices.',
    });
  } catch (err) {
    return next(err);
  }
}

export async function getActivity(req, res, next) {
  try {
    const activities = await userService.getUserActivityFeed(req.user.id);
    return res.status(200).json({
      success: true,
      data: { activities },
    });
  } catch (err) {
    return next(err);
  }
}

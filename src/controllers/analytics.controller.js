import * as analyticsService from '../services/analytics.service.js';
import { AppError } from '../utils/errors.js';

export async function getBoardAnalytics(req, res, next) {
  try {
    const data = await analyticsService.getBoardAnalytics(req.params.boardId, req.user.id);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function searchCards(req, res, next) {
  try {
    const { due } = req.query;
    if (due && !['overdue', 'upcoming', 'complete'].includes(due)) {
      throw new AppError('Invalid due filter. Must be overdue, upcoming, or complete.', 400);
    }
    const data = await analyticsService.searchCards(req.user.id, req.query);
    res.status(200).json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

export async function exportBoard(req, res, next) {
  try {
    const format = req.query.format || 'json';
    if (!['json', 'csv'].includes(format)) {
      throw new AppError('Invalid export format. Must be json or csv.', 400);
    }
    const result = await analyticsService.exportBoardData(req.params.boardId, req.user.id, format);

    if (result.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      return res.status(200).send(result.csv);
    }

    return res.status(200).json({ success: true, data: result.data });
  } catch (err) {
    next(err);
  }
}

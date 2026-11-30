import * as cardService from '../services/card.service.js';
import {
  createAttachmentSchema,
  createCardSchema,
  createChecklistItemSchema,
  createCommentSchema,
  createLabelSchema,
  moveCardSchema,
  toggleAssigneeSchema,
  updateCardSchema,
  updateChecklistItemSchema,
  updateLabelSchema,
} from '../validators/card.validator.js';

export async function createCard(req, res, next) {
  try {
    const data = createCardSchema.parse(req.body);
    const card = await cardService.createCard(req.user.id, data);
    return res.status(201).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function getCard(req, res, next) {
  try {
    const card = await cardService.getCardById(req.params.cardId, req.user.id);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function updateCard(req, res, next) {
  try {
    const data = updateCardSchema.parse(req.body);
    const card = await cardService.updateCard(req.params.cardId, req.user.id, data);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function moveCard(req, res, next) {
  try {
    const data = moveCardSchema.parse(req.body);
    const card = await cardService.moveCard(req.params.cardId, req.user.id, data);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function deleteCard(req, res, next) {
  try {
    await cardService.deleteCard(req.params.cardId, req.user.id);
    return res.status(200).json({ success: true, message: 'Card deleted successfully' });
  } catch (err) {
    return next(err);
  }
}

export async function listBoardLabels(req, res, next) {
  try {
    const labels = await cardService.listBoardLabels(req.params.boardId, req.user.id);
    return res.status(200).json({ success: true, data: { labels } });
  } catch (err) {
    return next(err);
  }
}

export async function createBoardLabel(req, res, next) {
  try {
    const data = createLabelSchema.parse(req.body);
    const label = await cardService.createBoardLabel(req.params.boardId, req.user.id, data);
    return res.status(201).json({ success: true, data: { label } });
  } catch (err) {
    return next(err);
  }
}

export async function updateBoardLabel(req, res, next) {
  try {
    const data = updateLabelSchema.parse(req.body);
    const label = await cardService.updateBoardLabel(req.params.labelId, req.user.id, data);
    return res.status(200).json({ success: true, data: { label } });
  } catch (err) {
    return next(err);
  }
}

export async function toggleCardLabel(req, res, next) {
  try {
    const card = await cardService.toggleCardLabel(
      req.params.cardId,
      req.params.labelId,
      req.user.id
    );
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function toggleAssignee(req, res, next) {
  try {
    const { userId } = toggleAssigneeSchema.parse(req.body);
    const card = await cardService.toggleCardAssignee(req.params.cardId, req.user.id, userId);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function addChecklistItem(req, res, next) {
  try {
    const data = createChecklistItemSchema.parse(req.body);
    const card = await cardService.addChecklistItem(req.params.cardId, req.user.id, data);
    return res.status(201).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function updateChecklistItem(req, res, next) {
  try {
    const data = updateChecklistItemSchema.parse(req.body);
    const card = await cardService.updateChecklistItem(req.params.itemId, req.user.id, data);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function deleteChecklistItem(req, res, next) {
  try {
    const card = await cardService.deleteChecklistItem(req.params.itemId, req.user.id);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function addComment(req, res, next) {
  try {
    const data = createCommentSchema.parse(req.body);
    const card = await cardService.addComment(req.params.cardId, req.user.id, data);
    return res.status(201).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function deleteComment(req, res, next) {
  try {
    const card = await cardService.deleteComment(req.params.commentId, req.user.id);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function addAttachment(req, res, next) {
  try {
    const data = createAttachmentSchema.parse(req.body);
    const card = await cardService.addAttachment(req.params.cardId, req.user.id, data);
    return res.status(201).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function toggleAttachmentCover(req, res, next) {
  try {
    const card = await cardService.toggleAttachmentCover(req.params.attachmentId, req.user.id);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

export async function deleteAttachment(req, res, next) {
  try {
    const card = await cardService.deleteAttachment(req.params.attachmentId, req.user.id);
    return res.status(200).json({ success: true, data: { card } });
  } catch (err) {
    return next(err);
  }
}

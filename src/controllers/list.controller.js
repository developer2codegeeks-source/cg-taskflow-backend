import * as listService from '../services/list.service.js';
import { createListSchema, updateListSchema } from '../validators/list.validator.js';

export async function getBoardLists(req, res, next) {
  try {
    const lists = await listService.getBoardListsWithCards(req.params.boardId, req.user.id);
    return res.status(200).json({ success: true, data: { lists } });
  } catch (err) {
    return next(err);
  }
}

export async function getArchivedItems(req, res, next) {
  try {
    const archived = await listService.getArchivedItems(req.params.boardId, req.user.id);
    return res.status(200).json({ success: true, data: archived });
  } catch (err) {
    return next(err);
  }
}

export async function createList(req, res, next) {
  try {
    const data = createListSchema.parse(req.body);
    const list = await listService.createList(req.user.id, data);
    return res.status(201).json({ success: true, data: { list } });
  } catch (err) {
    return next(err);
  }
}

export async function updateList(req, res, next) {
  try {
    const data = updateListSchema.parse(req.body);
    const list = await listService.updateList(req.params.listId, req.user.id, data);
    return res.status(200).json({ success: true, data: { list } });
  } catch (err) {
    return next(err);
  }
}

export async function deleteList(req, res, next) {
  try {
    await listService.deleteList(req.params.listId, req.user.id);
    return res.status(200).json({ success: true, message: 'List deleted successfully' });
  } catch (err) {
    return next(err);
  }
}

import { NextRequest, NextResponse } from 'next/server';
import {
  deleteFolderById,
  getDatabaseSnapshot,
  insertFolder,
  reorderUserFolders,
  updateFolderById,
} from '@/lib/db';
import { TabGroupColor } from '@/lib/types';
import {
  attachUserCookie,
  resolveUserIdFromRequest,
} from '@/lib/user-session';
import { apiError, readJsonBody } from '@/lib/api-route';

export async function POST(request: NextRequest) {
  try {
    const userId = resolveUserIdFromRequest(request);
    const body = await readJsonBody(request);
    if (!body) {
      return apiError(400, 'Invalid JSON body.');
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const parentId =
      typeof body.parent_id === 'string' && body.parent_id.trim()
        ? body.parent_id.trim()
        : null;
    const color =
      typeof body.color === 'string'
        ? (body.color as TabGroupColor)
        : undefined;

    if (!name) {
      return NextResponse.json(
        { error: 'Group name cannot be empty.' },
        { status: 400 }
      );
    }

    const folder = insertFolder(name, parentId, color, userId);
    const snapshot = getDatabaseSnapshot(userId);
    const response = NextResponse.json(
      { folder, folders: snapshot.folders },
      { status: 201 }
    );
    return attachUserCookie(response, userId);
  } catch (error) {
    return apiError(500, 'Failed to create group.', error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const userId = resolveUserIdFromRequest(request);
    const body = await readJsonBody(request);
    if (!body) {
      return apiError(400, 'Invalid JSON body.');
    }

    if (Array.isArray(body.ordered_ids)) {
      const folders = reorderUserFolders(body.ordered_ids, userId);
      return attachUserCookie(NextResponse.json({ folders }), userId);
    }

    const id = typeof body.id === 'string' ? body.id.trim() : '';
    if (!id) {
      return NextResponse.json(
        { error: 'Group ID is required.' },
        { status: 400 }
      );
    }
    const folders = updateFolderById(
      id,
      {
        name: typeof body.name === 'string' ? body.name.trim() : undefined,
        color: body.color as TabGroupColor | undefined,
        collapsed:
          typeof body.collapsed === 'boolean' ? body.collapsed : undefined,
        order_index:
          typeof body.order_index === 'number' ? body.order_index : undefined,
      },
      userId
    );
    return attachUserCookie(NextResponse.json({ folders }), userId);
  } catch (error) {
    return apiError(500, 'Failed to update group.', error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const userId = resolveUserIdFromRequest(request);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) {
      return NextResponse.json(
        { error: 'Group ID is required.' },
        { status: 400 }
      );
    }
    const result = deleteFolderById(id, userId);
    return attachUserCookie(NextResponse.json(result), userId);
  } catch (error) {
    return apiError(500, 'Failed to delete group.', error);
  }
}

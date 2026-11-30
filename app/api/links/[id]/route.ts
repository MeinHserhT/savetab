import { NextRequest, NextResponse } from 'next/server';
import { deleteLinkById, updateLinkById } from '@/lib/db';
import { containsCJK } from '@/lib/cjk-translate';
import { translateCJKTitleIfNeeded } from '@/lib/cjk-translate-server';
import {
  attachUserCookie,
  resolveUserIdFromRequest,
} from '@/lib/user-session';
import { apiError, readJsonBody } from '@/lib/api-route';

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const userId = resolveUserIdFromRequest(request);
    const { id } = await context.params;
    const body = await readJsonBody(request);
    if (!body) {
      return apiError(400, 'Invalid JSON body.');
    }

    const resolvedTitle =
      typeof body.title === 'string' && containsCJK(body.title)
        ? await translateCJKTitleIfNeeded(body.title)
        : body.title;

    const { link, links } = updateLinkById(
      id,
      {
        title: resolvedTitle,
        description: body.description,
        folder_id: body.folder_id,
        status: body.status,
        order_index:
          typeof body.order_index === 'number' ? body.order_index : undefined,
        tags: Array.isArray(body.tags) ? body.tags : undefined,
        image_url: body.image_url,
        reading_minutes: body.reading_minutes,
        video_duration: body.video_duration,
        channel_name: body.channel_name,
        target_link_id: body.target_link_id,
        position:
          body.position === 'before' || body.position === 'after'
            ? body.position
            : undefined,
      },
      userId
    );

    if (!link) {
      return NextResponse.json({ error: 'Link not found.' }, { status: 404 });
    }

    return attachUserCookie(NextResponse.json({ link, links }), userId);
  } catch (error) {
    return apiError(500, 'Failed to update link.', error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const userId = resolveUserIdFromRequest(request);
  const { id } = await context.params;
  const { deleted, links } = deleteLinkById(id, userId);

  if (!deleted) {
    return NextResponse.json({ error: 'Link not found.' }, { status: 404 });
  }

  return attachUserCookie(NextResponse.json({ deleted: true, links }), userId);
}

import { NextRequest, NextResponse } from 'next/server';
import { getDatabaseSnapshot, insertLink, updateLinkById } from '@/lib/db';
import { findDuplicateLinkByUrl } from '@/lib/kanban-rules';
import {
  extractYouTubeChannelName,
  extractYouTubeVideoId,
  isGenericPlaceholderTitle,
  resolveAbsoluteUrl,
  scrapeUrlMetadata,
  validateAndNormalizeUrl,
} from '@/lib/scraper';
import { containsCJK } from '@/lib/cjk-translate';
import {
  translateCJKTitleIfNeeded,
  translateCJKTitlesBatch,
} from '@/lib/cjk-translate-server';
import { LinkStatus } from '@/lib/types';
import {
  attachUserCookie,
  resolveUserIdFromRequest,
} from '@/lib/user-session';
import { apiError, readJsonBody } from '@/lib/api-route';

export async function GET(request: NextRequest) {
  const userId = resolveUserIdFromRequest(request);
  let snapshot = getDatabaseSnapshot(userId);

  const needsRepair = snapshot.links.filter((link) => {
    try {
      const parsed = new URL(link.url);
      const isYt = Boolean(extractYouTubeVideoId(parsed));
      const existingChannel = extractYouTubeChannelName(link);
      return (
        isGenericPlaceholderTitle(link.title) ||
        (isYt &&
          (!link.video_duration ||
            !existingChannel ||
            link.title.toLowerCase().startsWith('watch ') ||
            link.title.startsWith('YouTube Clip (')))
      );
    } catch {
      return false;
    }
  });

  if (needsRepair.length > 0) {
    await Promise.all(
      needsRepair.map(async (item) => {
        const refreshed = await scrapeUrlMetadata(item.url);
        const shouldUpdateTitle =
          refreshed.title && !isGenericPlaceholderTitle(refreshed.title);
        if (
          shouldUpdateTitle ||
          refreshed.video_duration ||
          refreshed.channel_name
        ) {
          updateLinkById(
            item.id,
            {
              title: shouldUpdateTitle ? refreshed.title : item.title,
              description:
                refreshed.channel_name || shouldUpdateTitle
                  ? refreshed.description
                  : item.description,
              image_url: refreshed.image_url || item.image_url,
              reading_minutes: refreshed.reading_minutes,
              video_duration: refreshed.video_duration ?? item.video_duration,
              channel_name:
                refreshed.channel_name ??
                extractYouTubeChannelName(item) ??
                item.channel_name,
            },
            userId
          );
        }
      })
    );
    snapshot = getDatabaseSnapshot(userId);
  }

  // Automatically translate any existing tab titles that contain Chinese, Korean, or Japanese characters/dialect
  const linksWithCJK = snapshot.links.filter((link) => containsCJK(link.title));
  if (linksWithCJK.length > 0) {
    const translations = await translateCJKTitlesBatch(
      linksWithCJK.map((l) => l.title)
    );
    let anyUpdated = false;
    for (const item of linksWithCJK) {
      const translated = translations[item.title];
      if (translated && translated !== item.title) {
        updateLinkById(item.id, { title: translated }, userId);
        anyUpdated = true;
      }
    }
    if (anyUpdated) {
      snapshot = getDatabaseSnapshot(userId);
    }
  }

  const response = NextResponse.json({
    links: snapshot.links,
    folders: snapshot.folders,
    user: snapshot.user,
  });
  return attachUserCookie(response, userId);
}

export async function POST(request: NextRequest) {
  try {
    const userId = resolveUserIdFromRequest(request);
    const body = await readJsonBody(request);
    if (!body) {
      return apiError(400, 'Invalid JSON body.');
    }
    const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
    if (!rawUrl) {
      return NextResponse.json(
        { error: 'A valid HTTP/HTTPS URL is required.' },
        { status: 400 }
      );
    }

    let parsedUrl: URL;
    try {
      parsedUrl = validateAndNormalizeUrl(rawUrl);
    } catch (validationErr) {
      return NextResponse.json(
        {
          error:
            validationErr instanceof Error
              ? validationErr.message
              : 'Invalid URL format.',
        },
        { status: 400 }
      );
    }

    const scraped = await scrapeUrlMetadata(rawUrl);
    // Client-supplied thumbnails are stored and rendered, so only http(s) URLs are kept.
    const clientImageUrl =
      typeof body.image_url === 'string'
        ? resolveAbsoluteUrl(body.image_url, parsedUrl)
        : null;

    const rawCandidateTitle =
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim()
        : scraped.title;
    const customTitle = containsCJK(rawCandidateTitle)
      ? await translateCJKTitleIfNeeded(rawCandidateTitle)
      : rawCandidateTitle;
    const customDescription =
      typeof body.description === 'string' && body.description.trim()
        ? body.description.trim()
        : scraped.description;
    const folderId =
      typeof body.folder_id === 'string' && body.folder_id.trim()
        ? body.folder_id.trim()
        : null;
    const status =
      body.status && Object.values(LinkStatus).includes(body.status)
        ? (body.status as LinkStatus)
        : LinkStatus.UNREAD;
    const tags = Array.isArray(body.tags)
      ? body.tags.filter((t: unknown) => typeof t === 'string')
      : ['saved-tab'];

    const preSnapshot = getDatabaseSnapshot(userId);
    const preExistingDuplicate = findDuplicateLinkByUrl(
      scraped.url,
      preSnapshot.links,
      preSnapshot.folders
    );

    const created = preExistingDuplicate
      ? updateLinkById(
          preExistingDuplicate.id,
          {
            title:
              !isGenericPlaceholderTitle(customTitle) &&
              isGenericPlaceholderTitle(preExistingDuplicate.title)
                ? customTitle
                : preExistingDuplicate.title,
            description:
              preExistingDuplicate.description || customDescription,
            image_url:
              preExistingDuplicate.image_url ||
              clientImageUrl ||
              scraped.image_url,
            reading_minutes:
              preExistingDuplicate.reading_minutes || scraped.reading_minutes,
            video_duration:
              preExistingDuplicate.video_duration ||
              scraped.video_duration ||
              null,
            channel_name:
              preExistingDuplicate.channel_name ||
              scraped.channel_name ||
              null,
          },
          userId
        )?.link ?? preExistingDuplicate
      : insertLink({
          user_id: userId,
          url: scraped.url,
          domain: scraped.domain,
          title: customTitle,
          description: customDescription,
          image_url: clientImageUrl || scraped.image_url,
          favicon: scraped.favicon,
          folder_id: folderId,
          tags,
          reading_minutes: scraped.reading_minutes,
          video_duration: scraped.video_duration ?? null,
          channel_name: scraped.channel_name ?? null,
          scrape_status: scraped.scrape_status,
          status,
          target_link_id:
            typeof body.target_link_id === 'string' ? body.target_link_id : null,
          position:
            body.position === 'before' || body.position === 'after'
              ? body.position
              : undefined,
        });

    const snapshot = getDatabaseSnapshot(userId);
    const response = NextResponse.json(
      {
        link: created,
        links: snapshot.links,
        folders: snapshot.folders,
        duplicateOfLinkId: preExistingDuplicate?.id ?? null,
        scrapeDiagnostics: scraped.diagnostics,
      },
      { status: 201 }
    );
    return attachUserCookie(response, userId);
  } catch (error) {
    return apiError(500, 'Failed to create link entry.', error);
  }
}

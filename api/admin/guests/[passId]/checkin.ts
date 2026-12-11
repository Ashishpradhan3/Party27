import { verifyRequestAdmin } from '../../../../server/adminSession.ts';
import {
  normalizePassId,
  PASS_ID_REGEX,
  updateGuestCheckIn,
} from '../../../../server/supabaseStore.ts';
import {
  extractQueryParam,
  readJsonBody,
  sendJson,
  type VercelRequest,
  type VercelResponse,
} from '../../../../server/vercelHttp.ts';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'PATCH') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const verified = verifyRequestAdmin(req.headers);
  if (!verified) {
    sendJson(res, 401, { error: 'Admin sign-in required.' });
    return;
  }

  const segments = (req.url || '').split('?')[0].split('/').filter(Boolean);
  const rawPassId =
    extractQueryParam(req, 'passId') ||
    (segments.length >= 2 ? segments[segments.length - 2] : '');
  const normalized = normalizePassId(rawPassId);

  if (!PASS_ID_REGEX.test(normalized)) {
    sendJson(res, 400, { error: 'Invalid Pass ID.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch {
    sendJson(res, 400, { error: 'Invalid request body.' });
    return;
  }

  const checkedIn = Boolean(body.checkedIn);
  const enteringCount =
    body.enteringCount !== undefined ? Number(body.enteringCount) : undefined;
  const selectedNames = Array.isArray(body.selectedNames)
    ? body.selectedNames.filter((n): n is string => typeof n === 'string')
    : undefined;
  const reset = Boolean(body.reset);

  try {
    const updated = await updateGuestCheckIn(normalized, {
      checkedIn,
      enteringCount,
      selectedNames,
      reset,
    });
    if (!updated) {
      sendJson(res, 404, { error: 'Guest pass not found.' });
      return;
    }
    sendJson(res, 200, { guest: updated });
  } catch (err) {
    sendJson(res, 500, {
      error: err instanceof Error ? err.message : 'Could not update check-in status.',
    });
  }
}

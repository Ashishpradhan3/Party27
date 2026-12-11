export async function setGuestCheckInAsAdmin(
  passId: string,
  checkedIn: boolean,
  options?: { enteringCount?: number; selectedNames?: string[]; reset?: boolean }
): Promise<GuestRecord> {
  const res = await fetch(`/api/admin/guests/${encodeURIComponent(passId)}/checkin`, {
    method: 'PATCH',
    headers: getAuthHeaders(),
    body: JSON.stringify({
      checkedIn,
      enteringCount: options?.enteringCount,
      selectedNames: options?.selectedNames,
      reset: options?.reset,
    }),
  });
  const data = (await res.json()) as { guest?: GuestRecord; error?: string };
  if (!res.ok || !data.guest) {
    throw new Error(data.error || 'Could not update check-in status.');
  }
  return data.guest;
}

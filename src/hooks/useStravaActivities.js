import { useEffect, useState } from 'react';
import { fetchStravaActivities, fetchTokenInfo } from '../utils/helpers';
import { getActivityStartDate } from '../utils/performanceMetrics';

const POLL_INTERVAL = 10 * 60 * 1000;
const SYNC_OVERLAP = 24 * 60 * 60 * 1000;
const LOCAL_KEY = 'activities';
const LAST_FETCHED_KEY = 'last_fetched_time';

const readActivities = () => JSON.parse(localStorage.getItem(LOCAL_KEY)) || [];

const startTime = (activity) => getActivityStartDate(activity)?.getTime() || 0;

const getAfter = (lastFetched) => {
  // Strava filters by start time, so include workouts still recording or syncing.
  if (lastFetched) return Math.floor((lastFetched - SYNC_OVERLAP) / 1000);

  const latest = readActivities().reduce(
    (time, activity) => Math.max(time, startTime(activity)),
    0,
  );
  return latest ? Math.floor(latest / 1000) - 1 : undefined;
};

export const useStravaActivities = ({ accessToken, onAuthError }) => {
  const [activities, setActivities] = useState(readActivities);
  const [loadingCount, setLoadingCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!accessToken) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    let fetching = false;

    const fetchActivities = async () => {
      if (fetching) return;

      const now = Date.now();
      const lastFetched = localStorage.getItem(LOCAL_KEY)
        ? Number(localStorage.getItem(LAST_FETCHED_KEY)) || 0
        : 0;
      if (lastFetched && now - lastFetched < POLL_INTERVAL) return;

      fetching = true;
      setLoadingCount(0);
      setIsLoading(true);

      try {
        const token = await fetchTokenInfo();
        if (cancelled || !token) return;

        const incoming = await fetchStravaActivities(
          token,
          (count) => {
            if (!cancelled) setLoadingCount(count);
          },
          getAfter(lastFetched),
        );
        if (cancelled) return;

        const merged = new Map(readActivities().map((activity) => [String(activity.id), activity]));
        const cachedCount = merged.size;
        incoming.forEach((activity) => {
          const id = String(activity.id);
          if (!merged.has(id)) merged.set(id, activity);
        });
        if (merged.size > cachedCount || !lastFetched) {
          const updated = Array.from(merged.values()).sort(
            (a, b) => startTime(b) - startTime(a),
          );
          setActivities(updated);
          localStorage.setItem(LOCAL_KEY, JSON.stringify(updated));
        }
        localStorage.setItem(LAST_FETCHED_KEY, String(now));
      } catch (error) {
        if (!cancelled) onAuthError(error);
      } finally {
        fetching = false;
        if (!cancelled) setIsLoading(false);
      }
    };

    fetchActivities();
    const intervalId = setInterval(fetchActivities, POLL_INTERVAL);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [accessToken, onAuthError]);

  return { activities, loadingCount, isLoading };
};

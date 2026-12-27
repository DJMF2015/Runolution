import { StrictMode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import axios from 'axios';
import { useStravaActivities } from '../hooks/useStravaActivities';

jest.mock('axios', () => ({ get: jest.fn() }));

const interval = 60 * 1000;
const start = Date.now() + interval;
const after = Math.floor(start / 1000) - 24 * 60 * 60;
const activity = (id) => ({
  id,
  start_date: new Date(start - (5 - id) * interval).toISOString(),
});
const onAuthError = jest.fn();

const renderActivities = () =>
  renderHook(() => useStravaActivities({ accessToken: 'token', onAuthError }), {
    wrapper: StrictMode,
  });

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(start);
  localStorage.setItem('access_token', JSON.stringify('token'));
});

afterEach(() => {
  jest.useRealTimers();
  jest.resetAllMocks();
  localStorage.clear();
});

test('counts unique activities per poll and applies the same cutoff to every page', async () => {
  axios.get
    .mockResolvedValueOnce({ status: 200, data: [activity(2), activity(1)] })
    .mockResolvedValueOnce({ status: 200, data: [] });

  const { result } = renderActivities();
  await waitFor(() => expect(result.current.loadingCount).toBe(2));
  expect(axios.get).toHaveBeenCalledTimes(2);
  expect(axios.get.mock.calls[0][0]).not.toContain('after=');

  axios.get
    .mockResolvedValueOnce({ status: 200, data: [activity(4)] })
    .mockResolvedValueOnce({ status: 200, data: [activity(4), activity(3)] })
    .mockResolvedValueOnce({ status: 200, data: [] });

  await act(async () => {
    jest.advanceTimersByTime(interval);
  });
  expect(axios.get.mock.calls.slice(2).map(([url]) => url)).toEqual(
    [1, 2, 3].map((page) =>
      expect.stringContaining(`page=${page}&after=${after}`),
    ),
  );
  expect(result.current.loadingCount).toBe(2);
  expect(result.current.activities.map(({ id }) => id)).toEqual([4, 3, 2, 1]);
  expect(JSON.parse(localStorage.getItem('activities'))).toEqual(result.current.activities);

  axios.get.mockResolvedValueOnce({ status: 200, data: [] });
  await act(async () => {
    jest.advanceTimersByTime(interval);
  });
  expect(axios.get.mock.calls[5][0]).toContain(`after=${after + interval / 1000}`);
  expect(result.current.loadingCount).toBe(0);
  expect(result.current.activities).toHaveLength(4);
});

test('keeps cached activities and retries from the last successful poll on failure', async () => {
  localStorage.setItem('activities', JSON.stringify([activity(1)]));
  localStorage.setItem('last_fetched_time', String(start));
  const { result } = renderActivities();
  expect(axios.get).not.toHaveBeenCalled();

  axios.get
    .mockResolvedValueOnce({ status: 200, data: [activity(2)] })
    .mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    jest.advanceTimersByTime(interval);
  });
  expect(result.current.isLoading).toBe(false);
  expect(result.current.activities).toEqual([activity(1)]);
  expect(localStorage.getItem('last_fetched_time')).toBe(String(start));

  axios.get.mockResolvedValueOnce({ status: 200, data: [] });
  await act(async () => {
    jest.advanceTimersByTime(interval);
  });
  expect(axios.get.mock.calls[2][0]).toContain(`after=${after}`);
});

test('adds a late upload in date order and uses fresh Strava data for duplicate IDs', async () => {
  localStorage.setItem('activities', JSON.stringify([activity(3), activity(1)]));
  localStorage.setItem('last_fetched_time', String(start - interval));
  const revised = { ...activity(3), name: 'Updated run' };
  axios.get
    .mockResolvedValueOnce({ status: 200, data: [activity(2), revised, activity(4)] })
    .mockResolvedValueOnce({ status: 200, data: [] });

  const { result } = renderActivities();
  await waitFor(() => expect(result.current.activities).toHaveLength(4));
  expect(result.current.activities).toEqual([activity(4), revised, activity(2), activity(1)]);
  expect(axios.get.mock.calls[0][0]).toContain(`after=${after - interval / 1000}`);
});

test('uses the newest cached start time when there is no poll timestamp', async () => {
  localStorage.setItem('activities', JSON.stringify([activity(1), activity(3)]));
  axios.get
    .mockResolvedValueOnce({ status: 200, data: [activity(4)] })
    .mockResolvedValueOnce({ status: 200, data: [] });

  const { result } = renderActivities();
  await waitFor(() => expect(result.current.activities[0]).toEqual(activity(4)));
  const latest = Math.floor(Date.parse(activity(3).start_date) / 1000);
  expect(axios.get.mock.calls[0][0]).toContain(`after=${latest - 1}`);
});

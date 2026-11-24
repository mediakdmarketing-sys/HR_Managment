import { useEffect, useSyncExternalStore } from "react";
import { getProfilePhotos } from "../api/userApi";
import { getUser } from "./auth";
import { setMyPhoto } from "./profilePhoto";

// Employee photos shared by every list and page. Avatars ask for a photo by employee id; the
// requests made while a page renders are sent together (up to 100 per request). A photo changed
// here is shown everywhere at once.
const BATCH = 100;
let owner = null;
const cache = new Map(); // id -> { mime, data } or null (no photo)
const pending = new Set();
const queue = new Set();
const listeners = new Set();
let timer = null;

const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const currentUserId = () => {
  const user = getUser();
  return user?._id ?? user?.id ?? null;
};
// Nothing carries over to another signed-in user.
const forOwner = () => {
  const user = currentUserId();
  if (user === owner) return;
  owner = user;
  cache.clear();
  pending.clear();
  queue.clear();
};

const flush = () => {
  timer = null;
  const ids = [...queue];
  queue.clear();
  for (let start = 0; start < ids.length; start += BATCH) {
    const chunk = ids.slice(start, start + BATCH);
    getProfilePhotos(chunk)
      .then((response) => {
        const photos = response.data?.data || {};
        // A photo saved while this was loading is newer than the answer.
        for (const id of chunk) if (!cache.has(id)) cache.set(id, photos[id] || null);
        emit();
      })
      // Not cached, so it is asked for again the next time the employee is shown.
      .catch(() => {})
      .finally(() => chunk.forEach((id) => pending.delete(id)));
  }
};

const request = (id) => {
  forOwner();
  if (!id || cache.has(id) || pending.has(id)) return;
  pending.add(id);
  queue.add(id);
  timer ??= setTimeout(flush, 0);
};

export const setEmployeePhoto = (id, photo) => {
  forOwner();
  cache.set(id, photo);
  if (id === owner) setMyPhoto(photo);
  emit();
};

export const useEmployeePhoto = (id) => {
  const photo = useSyncExternalStore(subscribe, () => cache.get(id) ?? null);
  useEffect(() => { request(id); }, [id]);
  return photo;
};

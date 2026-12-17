"use client";

import { useCallback, useEffect, useState } from "react";

import { Api, ApiError, type Document } from "@/lib/api/client";
import { createClient } from "@/lib/supabase/client";

export function useApi() {
  const [api, setApi] = useState<Api | null>(null);
  useEffect(() => {
    const supabase = createClient();
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => {
      setApi(session ? new Api(session.access_token) : null);
    });
    void supabase.auth.getSession().then(({ data }) => {
      // Only if the subscription has not already delivered a session.
      setApi((cur) => cur ?? (data.session ? new Api(data.session.access_token) : null));
    });
    return () => sub.subscription.unsubscribe();
  }, []);
  return api;
}

/** Documents the caller can access, with upload/delete/share actions that keep the list fresh. */
export function useDocuments(api: Api | null) {
  const [docs, setDocs] = useState<Document[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    (signal?: AbortSignal) =>
      api!.documents().then(
        (next) => {
          if (!signal?.aborted) {
            setDocs(next);
            setError(null);
          }
        },
        (e: unknown) => {
          if (!signal?.aborted) setError(e instanceof ApiError ? e.message : "could not load documents");
        },
      ),
    [api],
  );

  const refresh = useCallback(async () => {
    if (!api) return;
    await load();
  }, [api, load]);

  useEffect(() => {
    if (!api) return;
    const ctl = new AbortController();
    void load(ctl.signal);
    return () => ctl.abort();
  }, [api, load]);

  const upload = useCallback(
    async (file: File) => {
      if (!api) throw new ApiError(401, "not signed in");
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      // Storage policy: objects live under the uploader's own prefix only.
      const path = `${user!.id}/${crypto.randomUUID()}/${file.name}`;
      const { error: upErr } = await supabase.storage.from("documents").upload(path, file, { contentType: file.type });
      if (upErr) throw new ApiError(0, upErr.message);
      // Ingest is synchronous: the returned row is already ready (or failed, with a reason).
      const doc = await api.createDocument({
        storage_path: `documents/${path}`,
        title: file.name.replace(/\.[^.]+$/, ""),
        filename: file.name,
      });
      if (doc.status === "failed") throw new ApiError(0, doc.error ?? "could not read this file");
      await refresh();
      return doc;
    },
    [api, refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      await api!.deleteDocument(id);
      await refresh();
    },
    [api, refresh],
  );

  return { docs, error, refresh, upload, remove };
}

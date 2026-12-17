"use client";

import {
  deleteUnusedPollImages,
  MAX_OPTIONS,
  MIN_OPTIONS,
  uploadPollImage,
  type PollOptionView,
} from "@this-or-this/shared";
import { ImageIcon, ImagePlusIcon, PlusIcon, XIcon } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { OptionCard, PollCardGrid, UNTITLED } from "@/components/poll-cards";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ImagePrepError, prepareImage } from "@/lib/images/prepare-image";
import { createClient } from "@/lib/supabase/client";
import { cn } from "cn";
import { createPollAction, type CreatePollState } from "./actions";

type ImageState =
  | { status: "none" }
  | { status: "working" }
  | { status: "ready"; path: string; previewUrl: string }
  | { status: "error"; message: string };

interface OptionDraft {
  key: string;
  label: string;
  image: ImageState;
}

const initialState: CreatePollState = {};

/**
 * The create-poll form. Images are shrunk in the browser and uploaded as soon as they're picked
 * (straight to Supabase Storage, as the signed-in user); the poll itself is sent when the form
 * is submitted, carrying only the uploaded images' paths.
 */
export function CreatePollForm({ userId }: { userId: string }) {
  const [state, formAction, pending] = useActionState(createPollAction, initialState);
  // Created on first use, in the browser (this component also renders once on the server).
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);
  const supabase = () => (supabaseRef.current ??= createClient());
  const [title, setTitle] = useState("");
  const [options, setOptions] = useState<OptionDraft[]>(() =>
    Array.from({ length: MIN_OPTIONS }, (_, i) => ({ key: `o${i + 1}`, label: "", image: { status: "none" } })),
  );
  const nextKey = useRef(MIN_OPTIONS + 1);
  // The latest upload started for each option. A finished upload that is no longer the latest
  // (the image was replaced or removed meanwhile) is thrown away.
  const latestUpload = useRef(new Map<string, number>());
  const uploadCounter = useRef(0);

  // Free preview memory when leaving the page. (Uploaded files are NOT deleted here: leaving
  // usually means the poll was just created and is using them.)
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);
  useEffect(
    () => () => {
      for (const o of optionsRef.current) if (o.image.status === "ready") URL.revokeObjectURL(o.image.previewUrl);
    },
    [],
  );

  function updateOption(key: string, change: (o: OptionDraft) => OptionDraft) {
    setOptions((current) => current.map((o) => (o.key === key ? change(o) : o)));
  }

  /** Forgets an option's image: releases its preview and deletes the uploaded file (best effort). */
  function discardImage(image: ImageState) {
    if (image.status !== "ready") return;
    URL.revokeObjectURL(image.previewUrl);
    void deleteUnusedPollImages(supabase(), [image.path]);
  }

  async function pickImage(key: string, file: File | undefined) {
    if (!file) return;
    const uploadId = ++uploadCounter.current;
    latestUpload.current.set(key, uploadId);
    const previous = options.find((o) => o.key === key)?.image;
    if (previous) discardImage(previous);
    updateOption(key, (o) => ({ ...o, image: { status: "working" } }));

    let image: ImageState;
    try {
      const prepared = await prepareImage(file);
      const uploaded = await uploadPollImage(supabase(), { userId, data: prepared.blob, contentType: prepared.contentType });
      image = uploaded.ok
        ? { status: "ready", path: uploaded.value, previewUrl: URL.createObjectURL(prepared.blob) }
        : { status: "error", message: uploaded.error };
    } catch (e) {
      image = {
        status: "error",
        message: e instanceof ImagePrepError ? e.message : "The image couldn't be uploaded. Please try again.",
      };
    }

    if (latestUpload.current.get(key) !== uploadId) {
      discardImage(image); // replaced or removed while uploading
      return;
    }
    updateOption(key, (o) => ({ ...o, image }));
  }

  function removeImage(key: string) {
    latestUpload.current.delete(key);
    const option = options.find((o) => o.key === key);
    if (option) discardImage(option.image);
    updateOption(key, (o) => ({ ...o, image: { status: "none" } }));
  }

  function addOption() {
    const key = `o${nextKey.current++}`;
    setOptions((current) =>
      current.length >= MAX_OPTIONS ? current : [...current, { key, label: "", image: { status: "none" } }],
    );
  }

  function removeOption(key: string) {
    latestUpload.current.delete(key);
    const option = options.find((o) => o.key === key);
    if (option) discardImage(option.image);
    setOptions((current) => current.filter((o) => o.key !== key));
  }

  const uploading = options.some((o) => o.image.status === "working");
  const payload = JSON.stringify({
    title,
    options: options.map((o) => ({
      label: o.label,
      image_path: o.image.status === "ready" ? o.image.path : undefined,
    })),
  });

  // What voters will see. Empty text options get a placeholder so the card isn't blank.
  const previewOptions: PollOptionView[] = options.map((o, i) => ({
    id: o.key,
    position: i + 1,
    label: o.label.trim() || (o.image.status === "ready" ? null : `Option ${i + 1}`),
    imagePath: o.image.status === "ready" ? o.image.path : null,
    imageUrl: o.image.status === "ready" ? o.image.previewUrl : null,
  }));

  return (
    // One column on phones (form, preview, Post); on wide screens the preview sits on the right.
    <form action={formAction} className="grid w-full gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]" noValidate>
      <input type="hidden" name="poll" value={payload} />

      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-4xl font-extrabold tracking-tight">New poll</h1>
          <p className="text-base">
            Add {MIN_OPTIONS} to {MAX_OPTIONS} options. Each one can be text, a picture, or both.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="poll-title" className="text-base font-bold">
            Question (optional)
          </Label>
          <Input
            id="poll-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={140}
            placeholder="Which one would you pick?"
          />
        </div>

        <ol className="flex flex-col gap-5">
          {options.map((option, index) => (
            <li
              key={option.key}
              className="flex flex-col gap-3 rounded-2xl border-3 border-foreground bg-card p-4 shadow-hard-sm"
              data-testid="poll-option"
              aria-label={`Option ${index + 1}`}
            >
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={`${option.key}-label`} className="font-heading text-lg font-extrabold">
                  Option {index + 1}
                </Label>
                {options.length > MIN_OPTIONS && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => removeOption(option.key)}
                    aria-label={`Remove option ${index + 1}`}
                  >
                    <XIcon aria-hidden="true" />
                    Remove option
                  </Button>
                )}
              </div>
              <Input
                id={`${option.key}-label`}
                value={option.label}
                onChange={(e) => updateOption(option.key, (o) => ({ ...o, label: e.target.value }))}
                maxLength={120}
                placeholder="Text (optional if you add a picture)"
              />
              <OptionImage
                inputId={`${option.key}-image`}
                image={option.image}
                onPick={(file) => void pickImage(option.key, file)}
                onRemove={() => removeImage(option.key)}
              />
            </li>
          ))}
        </ol>

        {options.length < MAX_OPTIONS && (
          <Button type="button" variant="outline" onClick={addOption} className="self-start">
            <PlusIcon aria-hidden="true" />
            Add option
          </Button>
        )}
      </div>

      <section aria-labelledby="preview-heading" className="flex flex-col gap-3 lg:sticky lg:top-4 lg:row-span-2 lg:self-start">
        <h2 id="preview-heading" className="font-sans text-sm font-bold tracking-widest uppercase">
          Preview
        </h2>
        {/* A picture of the poll, not something to use: inert keeps it out of Tab order and screen readers. */}
        <div inert className="flex flex-col gap-4 rounded-2xl border-3 border-dashed border-foreground p-4" data-testid="poll-preview">
          <p className="font-heading text-2xl leading-tight font-extrabold text-balance">{title.trim() || UNTITLED}</p>
          <PollCardGrid count={previewOptions.length} layout="stacked" showVs className="h-[26rem]">
            {previewOptions.map((option, index) => (
              <li key={option.id} className="flex min-h-0">
                <OptionCard option={option} index={index} disabled />
              </li>
            ))}
          </PollCardGrid>
        </div>
      </section>

      <div className="flex flex-col gap-3 lg:col-start-1">
        {state.error && (
          <p id="form-error" role="alert" className="text-sm font-medium text-destructive">
            {state.error}
          </p>
        )}
        <Button type="submit" size="lg" disabled={pending || uploading} className="w-full sm:w-auto sm:self-start sm:px-10">
          {pending ? "Posting…" : uploading ? "Uploading pictures…" : "Post poll"}
        </Button>
      </div>
    </form>
  );
}

/** A big "pick a picture" target: a label wrapping a hidden file input (works with keyboard and screen readers). */
function PicturePicker({
  inputId,
  onPick,
  className,
  children,
}: {
  inputId: string;
  onPick: (file: File | undefined) => void;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <label htmlFor={inputId} className={cn("cursor-pointer has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-foreground/40", className)}>
      {children}
      <input
        id={inputId}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          onPick(e.target.files?.[0]);
          e.target.value = ""; // allow picking the same file again
        }}
      />
    </label>
  );
}

function OptionImage({
  inputId,
  image,
  onPick,
  onRemove,
}: {
  inputId: string;
  image: ImageState;
  onPick: (file: File | undefined) => void;
  onRemove: () => void;
}) {
  if (image.status === "working") {
    return (
      <p
        role="status"
        className="flex h-28 items-center justify-center rounded-xl border-3 border-dashed border-foreground bg-muted text-sm font-semibold motion-safe:animate-pulse"
      >
        Preparing and uploading picture…
      </p>
    );
  }

  if (image.status === "ready") {
    return (
      <div className="flex flex-col gap-3">
        {/* A local preview (blob: URL) of exactly what was uploaded; next/image doesn't apply. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={image.previewUrl} alt="Uploaded picture" className="h-44 w-full rounded-xl border-3 border-foreground object-cover" />
        <div className="flex flex-wrap gap-2">
          <PicturePicker inputId={inputId} onPick={onPick} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <ImageIcon aria-hidden="true" />
            Replace picture
          </PicturePicker>
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            Remove picture
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <PicturePicker
        inputId={inputId}
        onPick={onPick}
        className="flex h-28 flex-col items-center justify-center gap-1 rounded-xl border-3 border-dashed border-foreground bg-muted font-semibold transition-colors hover:bg-background"
      >
        <ImagePlusIcon aria-hidden="true" className="size-7" />
        Add picture
      </PicturePicker>
      {image.status === "error" && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {image.message}
        </p>
      )}
    </div>
  );
}
"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { parseGithubLink, TipError, tipPath } from "../lib/tip";

/** Start a tip from a pasted GitHub link, for people without the extension. */
export default function LinkForm() {
  const router = useRouter();
  const [link, setLink] = useState("");
  const [error, setError] = useState("");

  function open(event: FormEvent) {
    event.preventDefault();
    try {
      router.push(tipPath(parseGithubLink(link)));
    } catch (e) {
      setError(e instanceof TipError ? e.message : "That link could not be opened.");
    }
  }

  return (
    <form className="link-form" onSubmit={open} noValidate>
      <label htmlFor="github-link">Pull request or issue link</label>
      <div>
        <input
          id="github-link" type="url" inputMode="url" value={link}
          onChange={(e) => { setLink(e.target.value); setError(""); }}
          placeholder="https://github.com/owner/repo/pull/12" autoComplete="off" spellCheck={false}
          aria-invalid={!!error} aria-describedby="github-link-error"
        />
        <button>Send a tip</button>
      </div>
      <p id="github-link-error" role="alert">{error}</p>
    </form>
  );
}

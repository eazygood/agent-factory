import { z } from 'zod';

export const GITHUB_LOGIN_PATTERN = /^[A-Za-z0-9-]{1,39}$/;
export const REPO_NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;

// A GitHub App that acts on an issue is the sender, and its login is `<app>[bot]`.
export const GITHUB_SENDER_PATTERN = /^[A-Za-z0-9-]{1,39}(\[bot\])?$/;

// GitHub ids are int8; a safe integer is what a JS number can hold exactly.
export const GithubIdSchema = z.number().int().positive();

export const CommitSchema = z.string().regex(/^[0-9a-f]{40}$/);

#!/usr/bin/env bash
set -eu
IFS= read -rs -p 'New imgbae password: ' password
echo >&2
IFS= read -rs -p 'Confirm password: ' confirmation
echo >&2
[[ "$password" == "$confirmation" ]] || { echo 'Passwords do not match.' >&2; exit 1; }
printf %s "$password" | node --import tsx --input-type=module -e '
  import { readFileSync } from "node:fs";
  import { hashPassword } from "./apps/api/src/auth.ts";
  console.log(await hashPassword(readFileSync(0, "utf8")));
'

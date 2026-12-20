#!/usr/bin/env bash
set -Eeuo pipefail

source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
installer="$source_dir/scripts/install.sh"

if [[ ! -f "$installer" ]]; then
	printf 'Haali Roshni installer not found: %s\n' "$installer" >&2
	exit 1
fi

if [[ "$EUID" -ne 0 ]]; then
	exec sudo bash "$0" "$@"
fi

printf 'Updating the installed Haali Roshni service from:\n  %s\n' "$source_dir"
printf 'Existing service configuration and application state are preserved.\n\n'
exec bash "$installer"

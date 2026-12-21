#!/usr/bin/env python3
"""
track_row.py
==============
Pure-data model for one table row / one audio file. Deliberately has no
tkinter dependency so it can be built and unit tested by scan_engine.py
(and anything else) without a display.
"""

EDITABLE_FIELDS = ['title', 'artist', 'albumartist', 'album', 'track', 'disc', 'genre', 'year']


class TrackRow:
    """Holds the full state for one table row / one audio file."""

    def __init__(self, filepath, original_fields, original_comment="", extra_columns=None):
        self.filepath = filepath
        # The pristine values as read from the file on disk; never mutated.
        self.original_fields = dict(original_fields)
        self.original_comment = original_comment or ""
        # The values currently shown/edited; this is what gets written.
        self.fields = dict(original_fields)
        self.comment = original_comment or ""
        self.extra_columns = extra_columns or []  # e.g. ['track', 'disc'] for Artist mode
        self.mb_candidates = []  # list of dicts with same-shaped fields
        self.mb_selected_index = -1  # -1 == "Originale"
        self.has_comments = bool(original_comment)

    def mb_source_label(self):
        if self.mb_selected_index < 0:
            return "Originale"
        return f"MusicBrainz {self.mb_selected_index + 1}/{len(self.mb_candidates)}"

    def mb_source_options(self):
        opts = ["Originale"]
        for i in range(len(self.mb_candidates)):
            opts.append(f"MusicBrainz {i + 1}/{len(self.mb_candidates)}")
        return opts

    def apply_mb_selection(self, label):
        if label == "Originale":
            self.mb_selected_index = -1
            self.fields = dict(self.original_fields)
            return
        idx = int(label.split()[1].split('/')[0]) - 1
        self.mb_selected_index = idx
        candidate = self.mb_candidates[idx]
        for key in EDITABLE_FIELDS:
            if key in candidate and candidate[key]:
                self.fields[key] = candidate[key]

    def reset(self):
        self.fields = dict(self.original_fields)
        self.comment = self.original_comment
        self.mb_selected_index = -1

#!/usr/bin/env python3
"""
track_table.py
===============
Shared editable table widget (built on ttk.Treeview) used by all modes to
display and edit per-track metadata before writing.

Each row represents one audio file. Supported per-row features:
  - double-click any editable cell to edit it inline (Entry overlay)
  - a "Fonte (MB)" column with a Combobox listing "Originale" plus any
    MusicBrainz candidates found for that row; selecting one overwrites
    the editable fields with that candidate's values
  - a Reset button per row that restores the original values read from
    the file, discarding any manual edit or MusicBrainz selection
  - "Apply to all" buttons on column headers (Album Artist, Album, Genre,
    Year) that propagate the currently selected row's value for that
    column to every row in the table
  - a separate, explicit reset_all() that resets every row at once
    (intentionally NOT wired to "apply to all" on the per-row reset
    button, to avoid an accidental single click wiping all manual edits)

This widget does not perform MusicBrainz lookups itself; the calling
mode is responsible for populating `row.mb_candidates` ahead of time.
"""

import os
import tkinter as tk
from tkinter import ttk

from track_row import TrackRow, EDITABLE_FIELDS

# Light, high-contrast theme: dark text on light backgrounds throughout.
BG_COLOR = "#ffffff"
PANEL_COLOR = "#f2f2f2"
FG_COLOR = "#1a1a1a"
ACCENT_COLOR = "#2563eb"
ACCENT_GREEN = "#15803d"
ROW_ALT_COLOR = "#eef2f7"
BORDER_COLOR = "#c9c9c9"
FONT_NORMAL = ("Segoe UI", 10)
FONT_SMALL = ("Segoe UI", 9)
FONT_BOLD = ("Segoe UI", 10, "bold")

APPLY_ALL_FIELDS = {'albumartist', 'album', 'genre', 'year'}

COMMENT_TRUNCATE_LEN = 60


class TrackTable(tk.Frame):
    """
    columns: list of field keys to show, e.g.
        ['file','title','artist','albumartist','album','genre','year']
        or with extras: [..., 'track', 'disc']
    Comments are always shown as an extra column after the given columns.
    """

    def __init__(self, parent, columns, on_change=None):
        super().__init__(parent, bg=BG_COLOR)
        self.columns = columns
        self.on_change = on_change  # callback(row) invoked after any edit
        self.rows = []  # list[TrackRow], same order as tree items

        self._build_ui()

    # ------------------------------------------------------------------
    def _build_ui(self):
        header_frame = tk.Frame(self, bg=PANEL_COLOR)
        header_frame.pack(fill="x")

        hint = tk.Label(
            header_frame,
            text="Doppio click su una cella per modificarla manualmente. "
                 "Tieni premuto Shift o Cmd/Ctrl per selezionare pi\u00f9 righe (es. le tracce di un album), "
                 "poi fai doppio click su una cella di una delle righe selezionate per applicare "
                 "la modifica a tutte loro insieme. "
                 "Clicca l'intestazione di Album Artist / Album / Genere / Anno "
                 "per applicare il valore della riga attiva a TUTTE le righe della tabella. "
                 "La colonna 'Fonte (MB)' permette di scegliere tra il valore originale "
                 "e i risultati trovati su MusicBrainz. Scorri lateralmente per vedere tutte le colonne.",
            bg=PANEL_COLOR, fg="#444444", font=FONT_SMALL, wraplength=1200, justify="left"
        )
        hint.pack(padx=10, pady=6, anchor="w")

        tree_frame = tk.Frame(self, bg=BG_COLOR)
        tree_frame.pack(fill="both", expand=True)

        display_cols = list(self.columns) + ['comment', 'source', 'reset']
        self.display_cols = display_cols
        self.tree = ttk.Treeview(
            tree_frame, columns=display_cols, show="headings", selectmode="extended"
        )
        self._configure_columns(display_cols)

        vsb = ttk.Scrollbar(tree_frame, orient="vertical", command=self.tree.yview)
        hsb = ttk.Scrollbar(self, orient="horizontal", command=self.tree.xview)
        self.tree.configure(yscrollcommand=vsb.set, xscrollcommand=hsb.set)

        self.tree.grid(row=0, column=0, sticky="nsew")
        vsb.grid(row=0, column=1, sticky="ns")
        tree_frame.grid_rowconfigure(0, weight=1)
        tree_frame.grid_columnconfigure(0, weight=1)
        hsb.pack(fill="x", side="bottom")

        style = ttk.Style()
        style.configure("Treeview", background=BG_COLOR, fieldbackground=BG_COLOR,
                         foreground=FG_COLOR, rowheight=26, font=FONT_NORMAL)
        style.configure("Treeview.Heading", font=FONT_BOLD, foreground=FG_COLOR,
                         background=PANEL_COLOR)
        style.map("Treeview", background=[("selected", "#cfe2ff")],
                  foreground=[("selected", FG_COLOR)])

        self.tree.bind("<Button-1>", self._on_click, add=False)
        self.tree.bind("<Double-1>", self._on_double_click)

    def _on_click(self, event):
        """Without this, ttk.Treeview's default behaviour collapses a
        multi-row selection to just the clicked row on every plain click,
        including the first click of a double-click. That makes it
        impossible to double-click into a cell while keeping a Shift/Cmd
        multi-selection intact. If the click lands on a row that's
        already part of a current multi-row selection, we keep that
        selection instead of letting Tk collapse it to one row; this
        only matters when more than one row is already selected, so a
        normal single click on an unselected or singly-selected row is
        unaffected and behaves exactly as before."""
        row_id = self.tree.identify_row(event.y)
        current_selection = self.tree.selection()
        if row_id and len(current_selection) > 1 and row_id in current_selection:
            return "break"

    def _configure_columns(self, display_cols):
        col_labels = {
            'file': 'File originale', 'title': 'Titolo', 'artist': 'Artista',
            'albumartist': 'Album Artist', 'album': 'Album', 'track': 'Tr.',
            'disc': 'CD', 'genre': 'Genere', 'year': 'Anno',
            'comment': 'Commenti', 'source': 'Fonte (MB)', 'reset': 'Reset',
        }
        col_widths = {
            'file': 220, 'title': 180, 'artist': 140, 'albumartist': 140,
            'album': 160, 'track': 40, 'disc': 40, 'genre': 100, 'year': 60,
            'comment': 220, 'source': 150, 'reset': 60,
        }
        for col in display_cols:
            self.tree.heading(col, text=col_labels.get(col, col),
                                command=lambda c=col: self._on_header_click(c))
            self.tree.column(col, width=col_widths.get(col, 100), anchor="w", stretch=False)

    # ------------------------------------------------------------------
    def set_columns(self, columns):
        """Change which field columns are shown (e.g. switching between a
        mode without track/disc and one with them), keeping the same
        widget instance and rebuilding only the Treeview's column setup."""
        self.columns = columns
        display_cols = list(self.columns) + ['comment', 'source', 'reset']
        self.display_cols = display_cols
        self.tree.configure(columns=display_cols)
        self._configure_columns(display_cols)

    # ------------------------------------------------------------------
    def load_rows(self, rows):
        """rows: list[TrackRow]"""
        self.rows = rows
        self._refresh()

    def reset_all(self):
        """Explicit, separate action: reset every row to its original values."""
        for row in self.rows:
            row.reset()
            if self.on_change:
                self.on_change(row)
        self._refresh()

    def _refresh(self):
        self.tree.delete(*self.tree.get_children())
        for i, row in enumerate(self.rows):
            values = self._row_values(row)
            tag = 'odd' if i % 2 else 'even'
            self.tree.insert("", "end", iid=str(i), values=values, tags=(tag,))
        self.tree.tag_configure('odd', background=ROW_ALT_COLOR, foreground=FG_COLOR)
        self.tree.tag_configure('even', background=BG_COLOR, foreground=FG_COLOR)

    def _row_values(self, row):
        vals = []
        for col in self.columns:
            if col == 'file':
                vals.append(os.path.basename(row.filepath))
            else:
                vals.append(row.fields.get(col) or '')
        comment_display = row.comment or ''
        if len(comment_display) > COMMENT_TRUNCATE_LEN:
            comment_display = comment_display[:COMMENT_TRUNCATE_LEN] + '...'
        vals.append(comment_display)
        vals.append(row.mb_source_label())
        vals.append("\u21ba reset")
        return vals

    # ------------------------------------------------------------------
    def _on_header_click(self, col):
        if col not in APPLY_ALL_FIELDS:
            return
        selection = self.tree.selection()
        if not selection:
            return
        idx = int(selection[0])
        value = self.rows[idx].fields.get(col, '')
        for row in self.rows:
            row.fields[col] = value
            if self.on_change:
                self.on_change(row)
        self._refresh()

    def _on_double_click(self, event):
        region = self.tree.identify("region", event.x, event.y)
        if region != "cell":
            return
        row_id = self.tree.identify_row(event.y)
        col_id = self.tree.identify_column(event.x)
        if not row_id:
            return
        col_index = int(col_id.replace('#', '')) - 1
        col_name = self.display_cols[col_index]
        idx = int(row_id)
        row = self.rows[idx]

        # If the clicked row is part of a multi-row selection, edits to
        # text/comment fields apply to the whole group; reset and the
        # MusicBrainz source picker always stay single-row (see below).
        current_selection = self.tree.selection()
        if row_id in current_selection and len(current_selection) > 1:
            group_indices = [int(i) for i in current_selection]
        else:
            group_indices = [idx]

        if col_name == 'reset':
            row.reset()
            self._refresh()
            if self.on_change:
                self.on_change(row)
            return

        if col_name == 'file':
            return  # not editable

        if col_name == 'source':
            self._edit_source_cell(row_id, col_id, idx)
            return

        if col_name == 'comment':
            self._edit_comment_cell(row_id, col_id, idx, group_indices)
            return

        self._edit_text_cell(row_id, col_id, col_name, idx, group_indices)

    # ------------------------------------------------------------------
    def _edit_text_cell(self, row_id, col_id, col_name, idx, group_indices=None):
        x, y, w, h = self.tree.bbox(row_id, col_id)
        row = self.rows[idx]
        current_value = row.fields.get(col_name) or ''
        targets = group_indices or [idx]

        entry = tk.Entry(self.tree, font=FONT_NORMAL, bg=BG_COLOR, fg=FG_COLOR,
                          insertbackground=FG_COLOR)
        entry.insert(0, current_value)
        entry.select_range(0, tk.END)
        entry.place(x=x, y=y, width=w, height=h)
        entry.focus_set()

        def commit(event=None):
            new_value = entry.get().strip()
            for target_idx in targets:
                self.rows[target_idx].fields[col_name] = new_value
                if self.on_change:
                    self.on_change(self.rows[target_idx])
            entry.destroy()
            self._refresh()

        def cancel(event=None):
            entry.destroy()

        entry.bind("<Return>", commit)
        entry.bind("<FocusOut>", commit)
        entry.bind("<Escape>", cancel)

    def _edit_comment_cell(self, row_id, col_id, idx, group_indices=None):
        x, y, w, h = self.tree.bbox(row_id, col_id)
        row = self.rows[idx]
        targets = group_indices or [idx]

        entry = tk.Entry(self.tree, font=FONT_NORMAL, bg=BG_COLOR, fg=FG_COLOR,
                          insertbackground=FG_COLOR)
        entry.insert(0, row.comment or '')
        entry.select_range(0, tk.END)
        entry.place(x=x, y=y, width=w, height=h)
        entry.focus_set()

        def commit(event=None):
            new_comment = entry.get().strip()
            for target_idx in targets:
                target_row = self.rows[target_idx]
                target_row.comment = new_comment
                target_row.has_comments = bool(new_comment)
                if self.on_change:
                    self.on_change(target_row)
            entry.destroy()
            self._refresh()

        def cancel(event=None):
            entry.destroy()

        entry.bind("<Return>", commit)
        entry.bind("<FocusOut>", commit)
        entry.bind("<Escape>", cancel)

    def _edit_source_cell(self, row_id, col_id, idx):
        x, y, w, h = self.tree.bbox(row_id, col_id)
        row = self.rows[idx]
        options = row.mb_source_options()

        if len(options) == 1:
            return  # no MB candidates loaded for this row yet

        combo = ttk.Combobox(self.tree, values=options, font=FONT_NORMAL, state="readonly")
        combo.set(row.mb_source_label())
        combo.place(x=x, y=y, width=w, height=h)
        combo.focus_set()

        def commit(event=None):
            row.apply_mb_selection(combo.get())
            combo.destroy()
            self._refresh()
            if self.on_change:
                self.on_change(row)

        combo.bind("<<ComboboxSelected>>", commit)
        combo.bind("<FocusOut>", lambda e: combo.destroy())

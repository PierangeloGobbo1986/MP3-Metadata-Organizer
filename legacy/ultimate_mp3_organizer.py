#!/usr/bin/env python3
"""
Ultimate MP3 Renamer & Metadata Organizer
===========================================
Single-screen application: one drop/selection area accepts a single audio
file, a playlist folder (loose tracks), or an artist folder (albums, with
optional multi-disc CD subfolders). The input shape is auto-detected; the
same editable table and Save flow are used regardless of which shape was
given.

Drag & drop: uses tkinterdnd2 if it is importable AND its native "tkdnd"
Tcl package loads successfully in this environment. If either step
fails (this can happen per-virtualenv even when tkinterdnd2 works fine
elsewhere on the same machine), the app falls back automatically to a
plain Tk window with click-to-browse buttons, with no crash and no
extra steps required.

Requirements:
    pip install mutagen musicbrainzngs
Optional (enables drag & drop):
    pip install tkinterdnd2

Run:
    python ultimate_mp3_organizer.py
"""

import os
import threading
import tkinter as tk
from tkinter import ttk, filedialog, messagebox

import mp3_core as core
import scan_engine as engine
from track_table import TrackTable

# Drag & drop via tkinterdnd2 is disabled by default: in this environment
# it produced an extra empty "tk" window even when no error was raised
# (a known class of platform/venv-specific tkdnd quirks). The two
# "Seleziona file" / "Seleziona cartella" buttons cover the same actions
# reliably. To try drag & drop again later (e.g. after reinstalling
# tkinterdnd2 in this venv), just set this back to True.
ENABLE_DND_ATTEMPT = False

try:
    if ENABLE_DND_ATTEMPT:
        from tkinterdnd2 import DND_FILES, TkinterDnD
        HAS_DND_IMPORT = True
    else:
        HAS_DND_IMPORT = False
except ImportError:
    HAS_DND_IMPORT = False

# Light, high-contrast theme: dark text on light backgrounds throughout.
BG_COLOR = "#ffffff"
PANEL_COLOR = "#f2f2f2"
FG_COLOR = "#1a1a1a"
ACCENT_COLOR = "#93c5fd"
ACCENT_GREEN = "#86efac"
WARN_COLOR = "#b45309"
BORDER_COLOR = "#c9c9c9"
FONT_NORMAL = ("Segoe UI", 10)
FONT_BOLD = ("Segoe UI", 10, "bold")
FONT_HEADER = ("Segoe UI", 14, "bold")

APP_TITLE = "Ultimate MP3 Renamer & Metadata Organizer"

MODE_LABELS = {
    'single': "Single File",
    'playlist': "Playlist (cartella di brani sciolti)",
    'artist': "Artist Folder (album, eventuali CD multipli)",
}

COLUMNS_BY_MODE = {
    'single': ['file', 'title', 'artist', 'albumartist', 'album', 'genre', 'year'],
    'playlist': ['file', 'title', 'artist', 'albumartist', 'album', 'genre', 'year'],
    'artist': ['file', 'title', 'artist', 'albumartist', 'album', 'track', 'disc', 'genre', 'year'],
}


def flat_button(parent, text, command, bg, fg="black", state="normal"):
    """A consistently-styled, high-contrast button with black text."""
    return tk.Button(
        parent, text=text, command=command, bg=bg, fg=fg,
        activebackground=bg, activeforeground=fg, disabledforeground="#888888",
        relief="flat", font=FONT_BOLD, padx=18, pady=6, state=state,
        highlightthickness=0, bd=0, cursor="hand2"
    )


class App(tk.Frame):
    def __init__(self, root, dnd_enabled=False):
        super().__init__(root, bg=BG_COLOR)
        self.root = root
        self.dnd_enabled = dnd_enabled
        self.root.title(APP_TITLE)
        self.root.geometry("1350x820")
        self.root.configure(bg=BG_COLOR)
        self.pack(fill="both", expand=True)

        self.scan_result = None  # current engine.ScanResult

        self.clean_comments_var = tk.BooleanVar(value=False)

        self._build_top_bar()
        self._build_drop_zone()
        self._build_table_area()
        self._build_bottom_bar()

    # ------------------------------------------------------------------
    def _build_top_bar(self):
        bar = tk.Frame(self, bg=PANEL_COLOR)
        bar.pack(fill="x")
        tk.Label(bar, text=APP_TITLE, font=FONT_HEADER, bg=PANEL_COLOR, fg=FG_COLOR
                  ).pack(side="left", padx=16, pady=12)
        self.mode_badge = tk.Label(bar, text="", font=FONT_BOLD, bg=ACCENT_COLOR, fg="black",
                                     padx=10, pady=4)
        self.mode_badge.pack(side="right", padx=16)

    def _build_drop_zone(self):
        self.drop_frame = tk.Frame(self, bg="#f8fafc", height=130,
                                     highlightbackground=BORDER_COLOR, highlightthickness=2)
        self.drop_frame.pack(fill="x", padx=20, pady=16)
        self.drop_frame.pack_propagate(False)

        inner = tk.Frame(self.drop_frame, bg="#f8fafc")
        inner.pack(expand=True)

        if self.dnd_enabled:
            drop_text = ("\U0001F3B5  Trascina qui un file audio o una cartella, oppure usa il bottone qui sotto\n"
                          "(playlist di brani sciolti o cartella artista con album): il tipo viene riconosciuto automaticamente.")
        else:
            drop_text = ("\U0001F3B5  Seleziona un file audio singolo, oppure una cartella\n"
                          "(playlist di brani sciolti o cartella artista con album): il tipo viene riconosciuto automaticamente.")

        self.drop_label = tk.Label(
            inner, text=drop_text,
            bg="#f8fafc", fg="#475569", font=FONT_NORMAL, justify="center"
        )
        self.drop_label.pack(pady=(4, 12))

        btn_row = tk.Frame(inner, bg="#f8fafc")
        btn_row.pack()
        self.pick_input_btn = flat_button(btn_row, "\U0001F4C2  Seleziona input (file o cartella)",
                                            self._pick_input, bg=ACCENT_COLOR)
        self.pick_input_btn.pack(side="left", padx=8)

        if self.dnd_enabled:
            self.drop_frame.drop_target_register(DND_FILES)
            self.drop_frame.dnd_bind('<<Drop>>', self._on_drop)
            self.drop_label.drop_target_register(DND_FILES)
            self.drop_label.dnd_bind('<<Drop>>', self._on_drop)
            inner.drop_target_register(DND_FILES)
            inner.dnd_bind('<<Drop>>', self._on_drop)

    def _on_drop(self, event):
        # Same pattern used successfully in the user's own tkinterdnd2 app:
        # tkdnd wraps a path in {} only when it contains spaces, so a plain
        # strip of braces is sufficient and matches what already works there.
        path = event.data.strip().strip('{}')
        if path:
            self._load_path(path)

    def _build_table_area(self):
        self.table = TrackTable(self, COLUMNS_BY_MODE['playlist'], on_change=self._on_row_change)
        self.table.pack(fill="both", expand=True, padx=20)

    def _build_bottom_bar(self):
        bar = tk.Frame(self, bg=PANEL_COLOR)
        bar.pack(fill="x", side="bottom")

        left = tk.Frame(bar, bg=PANEL_COLOR)
        left.pack(side="left", padx=12, pady=10)

        self.comments_check = tk.Checkbutton(
            left, text="Pulisci commenti incorporati", variable=self.clean_comments_var,
            bg=PANEL_COLOR, fg=FG_COLOR, selectcolor="white", font=FONT_NORMAL,
            activebackground=PANEL_COLOR, activeforeground=FG_COLOR
        )
        self.comments_check.pack(side="left", padx=(4, 16))

        self.reset_all_btn = flat_button(left, "Reset tutti", self._on_reset_all,
                                           bg="#e2e8f0", fg=FG_COLOR, state="disabled")
        self.reset_all_btn.pack(side="left")

        self.status_label = tk.Label(bar, text="", bg=PANEL_COLOR, fg="#475569", font=FONT_NORMAL)
        self.status_label.pack(side="left", padx=16)

        self.save_btn = flat_button(bar, "Applica e salva tutto", self._on_save_all,
                                      bg=ACCENT_GREEN, state="disabled")
        self.save_btn.pack(side="right", padx=16, pady=10)

    # ------------------------------------------------------------------
    def _pick_input(self):
        """Single button, always offering both options explicitly: a
        small menu pops up with 'File audio' and 'Cartella', so the
        choice is always visible and never depends on history."""
        menu = tk.Menu(self, tearoff=0, font=FONT_NORMAL)
        menu.add_command(label="\U0001F3B5  File audio", command=self._pick_file)
        menu.add_command(label="\U0001F4C1  Cartella", command=self._pick_folder)

        x = self.pick_input_btn.winfo_rootx()
        y = self.pick_input_btn.winfo_rooty() + self.pick_input_btn.winfo_height()
        menu.tk_popup(x, y)

    def _pick_file(self):
        path = filedialog.askopenfilename(
            title="Seleziona un file audio",
            initialdir=os.path.expanduser("~/Desktop"),
            filetypes=[("Audio files", "*.mp3 *.flac *.ogg *.opus *.m4a *.mp4"), ("All files", "*.*")]
        )
        if path:
            self._load_path(path)

    def _pick_folder(self):
        path = filedialog.askdirectory(
            title="Seleziona una cartella (playlist o cartella artista)",
            initialdir=os.path.expanduser("~/Desktop")
        )
        if path:
            self._load_path(path)

    def _load_path(self, path):
        kind = core.detect_input_type(path)
        if kind is None:
            messagebox.showwarning(
                "Input non valido",
                "Il percorso selezionato non contiene file audio supportati, "
                "oppure non \u00e8 un file/cartella riconoscibile."
            )
            return

        display_name = os.path.basename(path.rstrip('/\\')) or path
        self.drop_label.config(text=f"\u2705  {display_name}")
        self.mode_badge.config(text=MODE_LABELS[kind])
        self.status_label.config(text="Lettura metadata e ricerca MusicBrainz in corso...")
        self.save_btn.config(state="disabled")
        self.reset_all_btn.config(state="disabled")
        threading.Thread(target=self._load_in_background, args=(path,), daemon=True).start()

    def _load_in_background(self, path):
        try:
            result = engine.load_input(path)
        except Exception as e:
            self.after(0, lambda: messagebox.showerror("Errore", f"Errore durante la lettura:\n{e}"))
            return
        self.scan_result = result
        self.after(0, self._on_loaded)

    def _on_loaded(self):
        result = self.scan_result
        if result is None or not result.rows:
            self.status_label.config(text="Nessun file audio trovato.")
            return

        columns = COLUMNS_BY_MODE[result.mode]
        self.table.set_columns(columns)
        self.table.load_rows(result.rows)

        comment_count = sum(1 for r in result.rows if r.has_comments)
        msg = f"{len(result.rows)} file caricati."
        if result.mode == 'artist':
            multi = sum(1 for a in result.albums if a.is_multi_disc)
            msg = f"{len(result.albums)} album, {len(result.rows)} tracce."
            if multi:
                msg += f" {multi} album multi-disco."
        if comment_count:
            msg += f" {comment_count} file con commenti incorporati."

        self.status_label.config(text=msg)
        self.save_btn.config(state="normal")
        self.reset_all_btn.config(state="normal")

    def _on_row_change(self, row):
        pass

    def _on_reset_all(self):
        if not self.scan_result:
            return
        if messagebox.askyesno("Reset tutti", "Riportare tutte le righe ai valori originali letti dai file? Le modifiche manuali e le selezioni MusicBrainz andranno perse."):
            self.table.reset_all()

    # ------------------------------------------------------------------
    def _on_save_all(self):
        result = self.scan_result
        if not result or not result.rows:
            return

        default_out = result.source_path.rstrip('/\\')
        if os.path.isfile(default_out):
            default_out = os.path.dirname(default_out)
        initial_dir = os.path.dirname(result.source_path.rstrip('/\\')) or default_out

        out_dir = filedialog.askdirectory(
            title="Scegli la cartella di destinazione",
            initialdir=initial_dir
        )
        if not out_dir:
            return

        comment_rows = [r for r in result.rows if r.has_comments]
        if self.clean_comments_var.get() and comment_rows:
            if not messagebox.askyesno(
                "Conferma pulizia commenti",
                f"{len(comment_rows)} file contengono commenti incorporati che verranno rimossi. Continuare?"
            ):
                return

        self.save_btn.config(state="disabled")
        threading.Thread(target=self._save_in_background, args=(result, out_dir), daemon=True).start()

    def _save_in_background(self, result, out_dir):
        errors = []
        written = 0

        if result.mode == 'artist':
            for i, row in enumerate(result.rows):
                album = result.albums[result.row_album_index[i]]
                album_dir_name = core.sanitize_filename(
                    f"{row.fields.get('album') or album.folder_name} - {row.fields.get('year') or ''}".strip(' -')
                )
                album_out_dir = os.path.join(out_dir, album_dir_name)
                ext = os.path.splitext(row.filepath)[1]
                new_name = core.build_track_filename(
                    row.fields.get('track'), row.fields.get('disc'),
                    row.fields.get('title'), album.is_multi_disc, ext
                )
                dest_path = os.path.join(album_out_dir, new_name)
                if os.path.exists(dest_path):
                    base, e = os.path.splitext(new_name)
                    dest_path = os.path.join(album_out_dir, f"{base} (2){e}")

                try:
                    core.safe_copy(row.filepath, dest_path)
                    write_fields = dict(row.fields)
                    if not album.is_multi_disc:
                        write_fields['disc'] = None
                    core.write_metadata(dest_path, write_fields)
                    if self.clean_comments_var.get():
                        core.clear_comments(dest_path)
                    elif row.comment != row.original_comment:
                        core.write_comment(dest_path, row.comment)
                    written += 1
                except Exception as e:
                    errors.append((os.path.basename(row.filepath), str(e)))
        else:
            os.makedirs(out_dir, exist_ok=True)
            for row in result.rows:
                ext = os.path.splitext(row.filepath)[1]
                new_name = core.build_single_filename(
                    row.fields.get('artist'), row.fields.get('title'),
                    row.fields.get('year'), ext
                )
                dest_path = os.path.join(out_dir, new_name)
                if os.path.exists(dest_path):
                    base, e = os.path.splitext(new_name)
                    dest_path = os.path.join(out_dir, f"{base} (2){e}")

                try:
                    core.safe_copy(row.filepath, dest_path)
                    write_fields = dict(row.fields)
                    write_fields['track'] = None
                    write_fields['disc'] = None
                    core.write_metadata(dest_path, write_fields)
                    if self.clean_comments_var.get():
                        core.clear_comments(dest_path)
                    elif row.comment != row.original_comment:
                        core.write_comment(dest_path, row.comment)
                    written += 1
                except Exception as e:
                    errors.append((os.path.basename(row.filepath), str(e)))

        self.after(0, lambda: self._on_save_done(written, errors, out_dir))

    def _on_save_done(self, written, errors, out_dir):
        self.save_btn.config(state="normal")
        summary = f"{written} file salvati in:\n{out_dir}"
        if errors:
            summary += f"\n\n{len(errors)} errori:\n" + "\n".join(f"- {n}: {e}" for n, e in errors[:10])
            messagebox.showwarning("Completato con errori", summary)
        else:
            messagebox.showinfo("Completato", summary)
        self.status_label.config(text=f"Salvati {written} file in {out_dir}")


def simple_text_dialog(parent, title, prompt, default=""):
    """A minimal modal text-input dialog (avoids pulling in extra deps)."""
    result = {"value": default}
    dlg = tk.Toplevel(parent)
    dlg.title(title)
    dlg.configure(bg=PANEL_COLOR)
    dlg.geometry("440x160")
    dlg.resizable(False, False)

    tk.Label(dlg, text=prompt, bg=PANEL_COLOR, fg=FG_COLOR, font=FONT_NORMAL,
              wraplength=400, justify="left").pack(padx=16, pady=(16, 8), anchor="w")
    entry = tk.Entry(dlg, font=FONT_NORMAL, bg="white", fg=FG_COLOR)
    entry.insert(0, default)
    entry.pack(padx=16, fill="x")

    def on_ok(event=None):
        result["value"] = entry.get().strip()
        dlg.destroy()

    def on_close():
        # Treat closing the dialog (X button) the same as confirming with
        # whatever was typed so far, rather than leaving the app hanging.
        on_ok()

    btn_frame = tk.Frame(dlg, bg=PANEL_COLOR)
    btn_frame.pack(pady=16)
    flat_button(btn_frame, "OK", on_ok, bg=ACCENT_COLOR).pack(side="left", padx=6)
    entry.bind("<Return>", on_ok)
    dlg.protocol("WM_DELETE_WINDOW", on_close)

    # Center the dialog on screen and make sure it's actually on top and
    # focused; relying only on transient()/grab_set() before the window is
    # mapped can leave an empty, unfocused window on some macOS/Tk builds.
    dlg.update_idletasks()
    sw, sh = dlg.winfo_screenwidth(), dlg.winfo_screenheight()
    w, h = 440, 160
    dlg.geometry(f"{w}x{h}+{(sw - w) // 2}+{(sh - h) // 3}")
    dlg.transient(parent)
    dlg.lift()
    dlg.attributes('-topmost', True)
    dlg.after(100, lambda: dlg.attributes('-topmost', False))
    dlg.focus_force()
    entry.focus_set()
    dlg.grab_set()

    parent.wait_window(dlg)
    return result["value"]


def main():
    dnd_enabled = False
    root = None

    if HAS_DND_IMPORT:
        try:
            root = TkinterDnD.Tk()
            dnd_enabled = True
        except Exception as e:
            print(f"[INFO] tkinterdnd2 importato ma non utilizzabile in questo ambiente "
                  f"({e}); il drag & drop sar\u00e0 disabilitato, restano disponibili i bottoni "
                  f"di selezione file/cartella.")
            root = None

    if root is None:
        root = tk.Tk()

    app = App(root, dnd_enabled=dnd_enabled)

    email = simple_text_dialog(
        root,
        title="MusicBrainz setup",
        prompt="Email di contatto per l'API MusicBrainz (richiesta dalle loro condizioni d'uso):",
        default=""
    )
    core.set_musicbrainz_contact(email or "user@example.com")

    root.mainloop()


if __name__ == "__main__":
    main()

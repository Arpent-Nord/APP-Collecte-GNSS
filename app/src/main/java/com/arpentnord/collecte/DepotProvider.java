package com.arpentnord.collecte;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * Donne accès en lecture, le temps d'un partage, aux fichiers d'un levé préparés dans le cache de l'application
 * (cache/depot/<levé>/<fichier>). Sert au bouton « Déposer au bureau » : le partage Android (OneDrive) lit
 * les fichiers par content://com.arpentnord.collecte.depot/<levé>/<fichier>.
 * Non exporté : seules les applications à qui le partage accorde la lecture (FLAG_GRANT_READ_URI_PERMISSION) y ont accès.
 */
public class DepotProvider extends ContentProvider {

    public static final String AUTHORITY = "com.arpentnord.collecte.depot";

    public static File root(android.content.Context c) { return new File(c.getCacheDir(), "depot"); }

    public static Uri uriFor(String job, String name) {
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(job).appendPath(name).build();
    }

    private File fileFor(Uri uri) throws FileNotFoundException {
        if (getContext() == null || uri.getPathSegments().size() != 2) throw new FileNotFoundException(String.valueOf(uri));
        File base = root(getContext());
        File f = new File(new File(base, uri.getPathSegments().get(0)), uri.getPathSegments().get(1));
        try {
            if (!f.getCanonicalPath().startsWith(base.getCanonicalPath() + File.separator)) throw new FileNotFoundException("hors du dépôt");
        } catch (java.io.IOException e) {
            throw new FileNotFoundException(e.getMessage());
        }
        if (!f.isFile()) throw new FileNotFoundException(f.getName());
        return f;
    }

    @Override public boolean onCreate() { return true; }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File f;
        try { f = fileFor(uri); } catch (FileNotFoundException e) { return null; }
        String[] cols = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor c = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
            else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
        }
        c.addRow(row);
        return c;
    }

    @Override public String getType(Uri uri) { return "text/plain"; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (mode != null && mode.contains("w")) throw new FileNotFoundException("lecture seule");
        return ParcelFileDescriptor.open(fileFor(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { return 0; }
}

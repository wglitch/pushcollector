"""Read-only USB export from the user's debug build on an authorized Android device."""
import csv
import json
import sqlite3
import subprocess
import tempfile
from pathlib import Path


def export(db, out):
    writer = csv.writer(out)
    writer.writerow(['id','received','package','app','title','body'])
    for payload, in db.execute('SELECT payload FROM queue WHERE sent!=2 ORDER BY created'):
        x = json.loads(payload)
        fields = [x[k] for k in ('id','received','package','package','title','body')]
        writer.writerow(["'"+v if isinstance(v,str) and
                         (v.startswith("'") or v.lstrip().startswith(('=','+','-','@')))
                         else v for v in fields])


if __name__ == '__main__':
    # Close the app first to finish writes to the default rollback-journal database.
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)/'collector.db'
        with path.open('wb') as out:
            subprocess.run(['adb','exec-out','run-as','se.pushcollector.archive',
                            'cat','databases/collector.db'], stdout=out, check=True)
        with sqlite3.connect(path) as db:
            if db.execute('PRAGMA integrity_check').fetchone()!=('ok',):
                raise ValueError('Ofullständig kopia')
            with open('pushcollector-v02.csv','x',encoding='utf-8-sig',newline='') as out:
                export(db,out)
        db.close()

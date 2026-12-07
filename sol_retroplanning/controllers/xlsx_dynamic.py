"""SOL Planning XLSX v2: dynamic, lossless action-plan interchange."""
from datetime import date, datetime, timedelta
from io import BytesIO
import re

import xlsxwriter

from . import xlsx_io as legacy
from ..resource_utils import encode_resources, decode_resources

OLD_MARKER = 'SOL_PLANNING_XLSX_V2'
MARKER = 'SOL_PLANNING_XLSX_V3'
SHEET = 'Plan d’action'
HEADERS = ['Type', 'Intitulé', 'Début prévu', 'Fin prévue', 'Priorité', 'Clôture', 'Statut', 'Commentaire', 'Couleur', 'Ressources (JSON)']
COLORS = {'teal': '#167D83', 'blue': '#3768B1', 'violet': '#7757A6', 'amber': '#A66B14', 'rose': '#B24F70', 'slate': '#596C80'}
MAX_ROWS = 100000  # explicit resource ceiling; never truncate
MAX_CELLS = 2500000


def _error(message):
    raise legacy.WorkbookError(message)


def _date(value):
    return date.fromisoformat(value) if value else None


def _rows(payload):
    for axis in payload['axes']:
        color = axis['color']
        if color not in COLORS:
            _error('Couleur d’axe inconnue.')
        yield ('Axe', axis, color, 0, False)
        for task in axis['activities']:
            children = task['children']
            yield ('Activité', task, color, 1, bool(children) and all(c['done'] for c in children))
            for child in children:
                yield ('Sous-tâche', child, color, 2, False)


def _status(task, auto_done=False):
    if task.get('done') or auto_done:
        return 'Terminé'
    start, end = _date(task.get('date_start')), _date(task.get('date_end'))
    today = date.today()
    if not start:
        return 'À planifier'
    if start > today:
        return 'À venir'
    if end and end < today:
        return 'En retard'
    return 'En cours'


def export_dynamic(payload, mode='complete'):
    if mode not in ('simple', 'complete'):
        _error('Mode d’export invalide.')
    rows = list(_rows(payload))
    if len(rows) > MAX_ROWS:
        _error('Classeur trop volumineux : export annulé sans troncature.')
    start, end = _date(payload['date_start']), _date(payload['date_end'])
    if not start or not end or end < start:
        _error('Période invalide.')
    weeks = []
    if mode == 'complete':
        # Include every dated task, even outside the plan period.
        dates = [d for kind, task, _, _, _ in rows if kind != 'Axe' for d in (_date(task.get('date_start')), _date(task.get('date_end'))) if d]
        lo, hi = min([start] + dates), max([end] + dates)
        first = lo - timedelta(days=lo.weekday())
        n = (hi - first).days // 7 + 1
        if n > 16384 - 3 or (len(rows) + 5) * (n + 3) > MAX_CELLS:
            _error('Calendrier trop volumineux. Utilisez l’export simple, qui conserve toutes les activités.')
        weeks = [first + timedelta(weeks=i) for i in range(n)]
    buf = BytesIO()
    with xlsxwriter.Workbook(buf, {'in_memory': True, 'strings_to_formulas': False, 'strings_to_urls': False}) as wb:
        sheet = wb.add_worksheet(SHEET)
        head = wb.add_format({'bold': True, 'bg_color': '#203B4C', 'font_color': '#FFFFFF', 'text_wrap': True, 'valign': 'vcenter'})
        title = wb.add_format({'bold': True, 'font_size': 16, 'font_color': '#203B4C'})
        muted = wb.add_format({'font_color': '#516170', 'text_wrap': True, 'valign': 'top'})
        df = wb.add_format({'num_format': 'dd/mm/yyyy', 'valign': 'top'})
        txt = wb.add_format({'text_wrap': True, 'valign': 'top'})
        taskfmt = [wb.add_format({'bold': level == 1, 'indent': level, 'text_wrap': True, 'valign': 'top'}) for level in range(3)]
        axisfmt = {c: wb.add_format({'bg_color': v, 'font_color': '#FFFFFF', 'bold': True, 'text_wrap': True}) for c, v in COLORS.items()}
        bars = {c: wb.add_format({'bg_color': v}) for c, v in COLORS.items()}
        def string(ws, r, c, val, fmt=None):
            val = str(val or '')
            if ws.write_string(r, c, val, fmt) != 0:
                _error('Texte hors limites Excel : export annulé sans troncature.')
        def dt(ws, r, c, val):
            if val:
                d = _date(val) if isinstance(val, str) else val
                # ISO text for pre-1900 dates, which Excel cannot display reliably.
                if d < date(1900, 3, 1):
                    string(ws, r, c, d.isoformat(), df)
                else:
                    ws.write_datetime(r, c, datetime.combine(d, datetime.min.time()), df)
        sheet.set_column('A:A', 15)
        sheet.set_column('B:B', 55)
        sheet.set_column('C:D', 15)
        sheet.set_column('E:G', 17)
        sheet.set_column('H:H', 65)
        sheet.set_column('I:I', 12, None, {'hidden': True})
        sheet.set_column('J:J', 55)
        sheet.freeze_panes(5, 2)
        sheet.outline_settings(True, False, False, False)
        string(sheet, 0, 0, 'Rétroplanning', title)
        string(sheet, 0, 1, payload['name'], title)
        sheet.set_row(0, 26)
        string(sheet, 1, 0, 'Période', muted)
        dt(sheet, 1, 1, start); dt(sheet, 1, 2, end)
        string(sheet, 2, 0, 'Description', muted)
        string(sheet, 2, 1, payload.get('description'), txt)
        sheet.set_row(2, 42)
        string(sheet, 3, 0, 'Format'); string(sheet, 3, 1, MARKER)
        sheet.set_row(3, None, None, {'hidden': True})
        sheet.write_row(4, 0, HEADERS, head)
        sheet.set_row(4, 25)
        reverse = {v: k for k, v in legacy.PRIORITIES.items()}
        for i, (kind, task, color, level, auto_done) in enumerate(rows, 5):
            sheet.set_row(i, None, None, {'level': level})
            fmt = axisfmt[color] if level == 0 else txt
            string(sheet, i, 0, kind, fmt)
            string(sheet, i, 1, task['name'], fmt if level == 0 else taskfmt[level])
            try:
                string(sheet, i, 9, encode_resources(task.get('resources')))
            except ValueError as exc:
                _error(str(exc))
            if level == 0:
                for c in range(2, 8): sheet.write_blank(i, c, None, fmt)
                string(sheet, i, 8, color)
                continue
            dt(sheet, i, 2, task.get('date_start')); dt(sheet, i, 3, task.get('date_end'))
            string(sheet, i, 4, reverse.get(task.get('priority'), ''), txt)
            string(sheet, i, 5, 'Terminé' if task.get('done') else 'Auto', txt)
            string(sheet, i, 6, _status(task, auto_done), txt)
            string(sheet, i, 7, task.get('comment'), txt)
        if weeks:
            cal = wb.add_worksheet('Calendrier')
            cal.freeze_panes(3, 3)
            cal.outline_settings(True, False, False, False)
            cal.set_column('A:A', 55); cal.set_column('B:C', 14)
            cal.set_column(3, len(weeks)+2, 10)
            string(cal, 0, 0, payload['name'], title)
            string(cal, 1, 0, 'Gantt hebdomadaire — dates du plan et des activités', muted)
            cal.write_row(2, 0, ['Activité / sous-tâche', 'Début', 'Fin'], head)
            wf = wb.add_format({'num_format': 'dd/mm/yy', 'bold': True, 'bg_color': '#203B4C', 'font_color': '#FFFFFF', 'align': 'center'})
            for j, week in enumerate(weeks, 3):
                if week < date(1900, 3, 1):
                    string(cal, 2, j, week.isoformat(), head)
                else:
                    cal.write_datetime(2, j, datetime.combine(week, datetime.min.time()), wf)
            for i, (kind, task, color, level, _) in enumerate(rows, 3):
                cal.set_row(i, None, None, {'level': level})
                string(cal, i, 0, task['name'], axisfmt[color] if not level else taskfmt[level])
                if not level:
                    for c in range(1, len(weeks)+3): cal.write_blank(i, c, None, axisfmt[color])
                    continue
                a, b = _date(task.get('date_start')), _date(task.get('date_end'))
                dt(cal, i, 1, a); dt(cal, i, 2, b)
                if a:
                    # No invented end date: an unfinished interval gets only a start marker.
                    last = b or a
                    left = max(0, (a - weeks[0]).days // 7)
                    right = min(len(weeks)-1, (last - weeks[0]).days // 7)
                    for j in range(left, right+1):
                        cal.write_blank(i, j+3, None, bars[color])
    raw = buf.getvalue()
    # The existing import package validator enforces ZIP size and decompression limits.
    legacy.package(raw)
    return raw


def parse_dynamic(parts, workbook, paths, ss):
    root = legacy.xml(parts[paths[SHEET]])
    cells = legacy.cellmap(root)
    def get(addr):
        value = legacy.value(cells.get(addr), ss, True)
        # OOXML escapes control characters and literal _xNNNN_ strings.
        return re.sub(r'_x([0-9A-Fa-f]{4})_', lambda m: chr(int(m.group(1), 16)), value)
    marker = get('B4')
    if marker not in (OLD_MARKER, MARKER) or [get(f'{c}5') for c in 'ABCDEFGHI'] != HEADERS[:9] or (get('J5') != (HEADERS[9] if marker == MARKER else '')):
        _error('En-têtes ou version du modèle SOL Planning invalides.')
    def row_resources(row):
        raw = get('J'+str(row))
        if marker == OLD_MARKER and raw.strip():
            _error('Ressources inattendues dans un fichier V2.')
        try:
            return decode_resources(raw)
        except ValueError as exc:
            _error('J%s : %s' % (row, exc))
    wp = workbook.find(legacy.Q('workbookPr'))
    epoch = date(1904, 1, 1) if wp is not None and wp.get('date1904') in ('true', '1') else legacy.EPOCH
    def text(addr, limit, required=False, strip=False):
        s = get(addr)
        if strip: s = s.strip()
        if (required and not s.strip()) or len(s) > limit:
            _error(f'{addr} : texte invalide (maximum {limit} caractères).')
        return s
    def day(addr):
        return legacy.parse_date(get(addr), addr, epoch)
    def iso(d): return d.isoformat() if d else False
    name = text('B1', 200, True)
    start, end = day('B2'), day('C2')
    if not start or not end or end < start or (end-start).days > 3660:
        _error('Période du rétroplanning invalide.')
    description = text('B3', 20000)
    axes, axis, parent = [], None, None
    row_numbers = set()
    for addr in cells:
        m = re.fullmatch(r'[A-Z]+(\d+)', addr or '')
        if m and int(m.group(1)) >= 6:
            row_numbers.add(int(m.group(1)))
    row_numbers = sorted(row_numbers)
    if len(row_numbers) > MAX_ROWS:
        _error('Trop de lignes à importer.')
    activities = children = 0
    for r in row_numbers:
        kind = get(f'A{r}').strip()
        if not kind:
            if any(get(f'{c}{r}').strip() for c in 'BCDEFHIJ'):
                _error(f'Ligne {r} : données sans type.')
            continue
        label = text(f'B{r}', 500, True)
        if kind == 'Axe':
            color = get(f'I{r}').strip()
            if color not in COLORS or any(get(f'{c}{r}').strip() for c in 'CDEFH'):
                _error(f'Ligne {r} : axe invalide.')
            axis = {'name': label, 'color': color, 'activities': []}
            resources = row_resources(r)
            if resources:
                axis['resources'] = resources
            axes.append(axis); parent = None
            continue
        if kind not in ('Activité', 'Sous-tâche') or axis is None or (kind == 'Sous-tâche' and parent is None):
            _error(f'Ligne {r} : hiérarchie invalide.')
        a, b = day(f'C{r}'), day(f'D{r}')
        if b and (not a or b < a): _error(f'Ligne {r} : dates incohérentes.')
        priority, closed = get(f'E{r}').strip(), get(f'F{r}').strip()
        if priority not in ('', *legacy.PRIORITIES) or closed not in ('', 'Auto', 'Terminé'):
            _error(f'Ligne {r} : priorité ou clôture invalide.')
        task = {'name': label, 'date_start': iso(a), 'date_end': iso(b), 'priority': legacy.PRIORITIES.get(priority, False), 'done': closed == 'Terminé', 'comment': text(f'H{r}', 20000)}
        resources = row_resources(r)
        if resources:
            task['resources'] = resources
        if kind == 'Activité':
            task['children'] = []; axis['activities'].append(task); parent = task; activities += 1
        else:
            parent['children'].append(task); children += 1
    return {'name': name, 'date_start': iso(start), 'date_end': iso(end), 'description': description, 'axes': axes, 'warnings': [], 'activity_count': activities, 'child_count': children}


def parse_any(raw):
    parts = legacy.package(raw)
    w, paths = legacy.sheets(parts)
    if SHEET in paths:
        return parse_dynamic(parts, w, paths, legacy.shared(parts))
    return legacy.parse_workbook(raw)

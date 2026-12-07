"""Validation commune des ressources SOL Planning (sans requêtes réseau)."""
import json
from urllib.parse import urlsplit

MAX_RESOURCES = 20


def clean_resources(value):
    if value is None or value is False:
        return []
    if not isinstance(value, list) or len(value) > MAX_RESOURCES:
        raise ValueError('Ressources : 20 liens maximum par élément.')
    result = []
    for item in value:
        if not isinstance(item, dict) or set(item) - {'url', 'description'}:
            raise ValueError('Ressource invalide.')
        url, desc = item.get('url', ''), item.get('description', '')
        if not isinstance(url, str) or not isinstance(desc, str):
            raise ValueError('URL ou description invalide.')
        url = url.strip()
        if not url and not desc.strip():
            continue
        if len(url) > 2048 or len(desc) > 1000 or not url:
            raise ValueError('Ressource : URL obligatoire (2048 caractères max.) ; description 1000 caractères max.')
        if '\\' in url or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in url):
            raise ValueError('URL invalide : espaces ou caractères interdits.')
        try:
            parsed = urlsplit(url)
            if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username is not None or parsed.password is not None:
                raise ValueError()
            _ = parsed.port
            # Require a host which can be represented as a DNS name or IPv6 literal.
            if any(c in parsed.hostname for c in '<>"\'{}|^`%'):
                raise ValueError()
            parsed.hostname.encode('idna')
        except (ValueError, UnicodeError):
            raise ValueError('Utilisez une URL HTTP ou HTTPS valide, sans identifiants intégrés.')
        # PostgreSQL JSONB rejects NUL and invalid Unicode surrogates.
        try:
            if '\x00' in desc:
                raise ValueError()
            desc.encode('utf-8'); url.encode('utf-8')
        except (ValueError, UnicodeError):
            raise ValueError('Caractère invalide dans la ressource.')
        result.append({'url': url, 'description': desc})
    encoded = json.dumps(result, ensure_ascii=False)
    if len(encoded.encode('utf-16-le')) // 2 > 20000:
        raise ValueError('Ressources trop volumineuses pour un export Excel sans troncature.')
    return result


def decode_resources(value):
    if isinstance(value, str):
        try:
            value = json.loads(value) if value.strip() else []
        except ValueError:
            raise ValueError('Format des ressources invalide.')
    return clean_resources(value)


def encode_resources(value):
    resources = clean_resources(value)
    return json.dumps(resources, ensure_ascii=False) if resources else ''

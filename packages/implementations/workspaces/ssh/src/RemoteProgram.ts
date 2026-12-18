/**
 * 通过 python3 -c 临时执行的远端文件协议，不在远端写入程序或启动服务。
 * 请求通过 stdin JSON 传递；文件路径以目录描述符逐段打开并拒绝 symlink 竞态。
 * 只依赖已安装的 Python 3.8+、POSIX 文件系统和搜索时使用的 ripgrep。
 */
import { file_read_window_bytes } from "@downcity/type/workspace";

export const remote_program = String.raw `
import os, sys, json, stat, base64, hashlib, tempfile, datetime, subprocess, errno, fcntl, ctypes, shutil, codecs, signal, time, re
request = json.load(sys.stdin)
root = os.path.realpath(request['root'])
operation = request['operation']
arguments = request.get('arguments', {})
if (operation != 'validate' or not arguments.get('resolve_root', False)) and root != os.path.normpath(request['root']):
    raise RuntimeError('Registered SSH root now resolves through a symbolic link; reconnect and verify the directory')
# 从 / 开始逐段 openat，关闭根路径祖先被替换为符号链接的竞态窗口。
root_fd = os.open('/', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
try:
    for component in root.split('/'):
        if not component: continue
        next_fd = os.open(component, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root_fd)
        os.close(root_fd)
        root_fd = next_fd
except:
    os.close(root_fd)
    raise
MAX_FILE = 64 * 1024 * 1024
MAX_WRITE = 1024 * 1024
MAX_WINDOW = ${file_read_window_bytes}

def fail(code, message):
    raise ValueError(code + ': ' + message)

def relative(value):
    candidate = os.path.realpath(value if os.path.isabs(value) else os.path.join(root, value))
    if os.path.commonpath([root, candidate]) != root:
        fail('sandbox_denied', 'Path escapes remote Workspace')
    return os.path.relpath(candidate, root)

def parent(value, create=False):
    parts = relative(value).split('/')
    descriptor = os.dup(root_fd)
    try:
        for part in parts[:-1]:
            if part == '.': continue
            if create:
                try: os.mkdir(part, dir_fd=descriptor)
                except FileExistsError: pass
            next_fd = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
            os.close(descriptor)
            descriptor = next_fd
        return descriptor, parts[-1]
    except:
        os.close(descriptor)
        raise

def open_file(value):
    descriptor, name = parent(value)
    try:
        result = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=descriptor)
        if not stat.S_ISREG(os.fstat(result).st_mode):
            os.close(result)
            fail('not_a_file', 'Expected a regular file')
        return os.fdopen(result, 'rb')
    finally: os.close(descriptor)

def metadata(value):
    descriptor, name = parent(value)
    try:
        info = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
        if stat.S_ISLNK(info.st_mode): fail('sandbox_denied', 'Symlink changed during access')
        return {'size': info.st_size, 'modified_at': info.st_mtime * 1000, 'is_directory': stat.S_ISDIR(info.st_mode), 'is_file': stat.S_ISREG(info.st_mode)}
    finally: os.close(descriptor)

def read_bytes(value):
    with open_file(value) as stream:
        if os.fstat(stream.fileno()).st_size > MAX_FILE: fail('file_too_large', 'File exceeds 64 MiB')
        content = stream.read(MAX_FILE + 1)
        if len(content) > MAX_FILE: fail('file_too_large', 'File exceeds 64 MiB')
        return content

def info_version(info):
    return '%s:%s:%s:%s:%s' % (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)

def current_version(value):
    try:
        with open_file(value) as stream: return info_version(os.fstat(stream.fileno()))
    except FileNotFoundError: return None

def changed_file():
    fail('file_changed', 'Read this file again, review its content, then retry with the latest version. Do not overwrite to bypass a conflict.')

def write_atomic(value, content, overwrite=True, expected=None, expected_version=None):
    descriptor, name = parent(value, True)
    if name == '.': fail('invalid_path', 'Cannot replace Workspace root')
    temporary_name = '.downcity-' + os.urandom(16).hex()
    try:
        # 父目录锁协调本适配器的写事务，完整内容只在同目录原子替换时可见。
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        mode = 0o666
        exists = False
        try:
            info = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
            if not stat.S_ISREG(info.st_mode): fail('not_a_file', 'Expected a regular file')
            exists = True
            mode = stat.S_IMODE(info.st_mode)
        except FileNotFoundError: pass
        if exists and not overwrite: fail('file_exists', 'File already exists; use overwrite=true')
        if expected == 'missing' and exists: fail('file_changed', 'File was created before commit')
        if expected not in [None, 'missing'] and (not exists or hashlib.sha256(read_bytes(value)).hexdigest() != expected): fail('file_changed', 'File changed before commit')
        temporary_fd = os.open(temporary_name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode, dir_fd=descriptor)
        with os.fdopen(temporary_fd, 'wb') as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
            if exists: os.fchmod(stream.fileno(), mode)
            # 临时文件落盘后、提交前复核；外部编辑器不遵循工具锁，仍不构成 OS CAS。
            if expected_version and current_version(value) != expected_version: changed_file()
            if expected == 'missing' and current_version(value) is not None: changed_file()
            if expected not in [None, 'missing'] and hashlib.sha256(read_bytes(value)).hexdigest() != expected: changed_file()
            if overwrite:
                os.rename(temporary_name, name, src_dir_fd=descriptor, dst_dir_fd=descriptor)
            else:
                os.link(temporary_name, name, src_dir_fd=descriptor, dst_dir_fd=descriptor, follow_symlinks=False)
                os.unlink(temporary_name, dir_fd=descriptor)
            committed_version = info_version(os.fstat(stream.fileno()))
        try: os.fsync(descriptor)
        except OSError as error:
            if error.errno != errno.EINVAL: raise
        return exists, committed_version
    finally:
        try: os.unlink(temporary_name, dir_fd=descriptor)
        except FileNotFoundError: pass
        os.close(descriptor)

def remove_entry(descriptor, name):
    info = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
    if stat.S_ISDIR(info.st_mode):
        child_fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
        try:
            for entry in os.listdir(child_fd): remove_entry(child_fd, entry)
        finally: os.close(child_fd)
        os.rmdir(name, dir_fd=descriptor)
    else: os.unlink(name, dir_fd=descriptor)

def text_encoding(content):
    if content.startswith(b'\xff\xfe'): return 'utf-16le', 'utf-16-le', 2
    if content.startswith(b'\xfe\xff'): return 'utf-16be', 'utf-16-be', 2
    return 'utf-8', 'utf-8', 3 if content.startswith(b'\xef\xbb\xbf') else 0

def file_action():
    value = arguments['input']['file_path']
    absolute = os.path.join(root, relative(value))
    lock_root = os.path.join(tempfile.gettempdir(), 'downcity-file-actions-' + str(os.getuid()))
    os.makedirs(lock_root, mode=0o700, exist_ok=True)
    lock_path = os.path.join(lock_root, hashlib.sha256(absolute.encode('utf-8')).hexdigest() + '.flock')
    # 固定 inode 的 flock，进程退出自动释放；锁文件不能 unlink，避免出现两把锁。
    descriptor = os.open(lock_path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        deadline = time.monotonic() + 10
        while True:
            try:
                fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline: fail('internal_error', 'Remote file tool lock timed out')
                time.sleep(0.02)
        if os.path.join(root, relative(value)) != absolute: changed_file()
        result = file_action_unlocked()
        if result.get('file_version') != current_version(value): changed_file()
        return result
    finally: os.close(descriptor)

# 行定位只扫描原编码的 CR/LF 单元；支持跨块 CRLF，不加载整个文件。
def locate_text_line(stream, size, encoding, bom_size, target):
    width = 1 if encoding == 'utf-8' else 2
    position, line, previous_cr = bom_size, 0, False
    if not target: return position
    while position < size:
        stream.seek(position)
        chunk = stream.read(MAX_WINDOW)
        if not chunk: break
        for index in range(0, len(chunk) - width + 1, width):
            unit = chunk[index] if width == 1 else int.from_bytes(chunk[index:index+2], 'little' if encoding == 'utf-16-le' else 'big')
            if previous_cr:
                previous_cr = False
                if unit == 10:
                    if line == target: return position + index + width
                    continue
                if line == target: return position + index
            if unit in (10, 13):
                line += 1
                if unit == 13: previous_cr = True
                elif line == target: return position + index + width
        position += len(chunk)
    return size

def count_text_lines(text):
    return 0 if not text else text.count('\n') + (0 if text.endswith('\n') else 1)

def file_action_unlocked():
    action = arguments['action']
    data = arguments['input']
    allowed = {'read': {'file_path', 'range'}, 'write': {'file_path', 'content', 'overwrite', 'expected_version'}, 'edit': {'file_path', 'edits', 'expected_version'}}
    if action not in allowed or set(data) - allowed[action]: fail('invalid_path', 'Invalid file action input fields')
    if data.get('expected_version') is not None and (not isinstance(data['expected_version'], str) or not data['expected_version']): fail('invalid_path', 'expected_version must be a non-empty file_version')
    value = data['file_path']
    absolute = os.path.join(root, relative(value))
    if action == 'read':
        with open_file(value) as stream:
            info = os.fstat(stream.fileno())
            version = '%s:%s:%s:%s:%s' % (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
            selection = data.get('range') or {'type': 'lines'}
            if selection.get('expected_version') and selection['expected_version'] != version: fail('file_changed', 'File changed; read from the beginning')
            sample = stream.read(8192)
            encoding_name, encoding, bom_size = text_encoding(sample)
            binary = sample.startswith(b'%PDF-') or (encoding == 'utf-8' and b'\x00' in sample)
            try: codecs.getincrementaldecoder(encoding)().decode(sample[bom_size:], final=False)
            except UnicodeDecodeError: binary = True
            if binary:
                return dict(success=True, file_path=absolute, total_bytes=info.st_size, total_lines=0, start_line=0, end_line=-1, content='', truncated=False, type='binary', file_version=version)
            start = max(0, int(selection.get('offset', 0)))
            byte_mode = selection['type'] == 'bytes'
            limit = min(2000, max(1, int(selection.get('limit', 500))))
            width = 1 if encoding == 'utf-8' else 2
            if byte_mode:
                if width == 2 and start % 2: fail('encoding_error', 'UTF-16 byte offset must be aligned')
                start_byte = min(start, info.st_size)
            else:
                start_byte = locate_text_line(stream, info.st_size, encoding, bom_size, start)
            stream.seek(start_byte)
            output = stream.read(MAX_WINDOW * width + 4)
            try:
                decoder = codecs.getincrementaldecoder(encoding)()
                text = decoder.decode(output, final=stream.tell() >= info.st_size)
            except UnicodeDecodeError: fail('encoding_error', 'Text contains invalid encoded characters; use next_byte_offset')
            skipped_bom = bom_size if start_byte == 0 and text.startswith('\ufeff') else 0
            if skipped_bom: text = text[1:]
            decoded_text = text
            complete_source = start_byte <= bom_size and stream.tell() == info.st_size
            normalized = text.replace('\r\n', '\n').replace('\r', '\n')
            total_lines = count_text_lines(normalized) if complete_source else None
            sha256 = hashlib.sha256(sample[:start_byte] + output).hexdigest() if complete_source else None
            if not byte_mode:
                for index, match in enumerate(re.finditer(r'\r\n|\r|\n', text), 1):
                    if index == limit:
                        text = text[:match.end()]
                        break
            def packet(end):
                selected = text[:end]
                # CRLF 只能规范化一次；未到 EOF 的 CR 留给下页。
                if selected.endswith('\r') and (decoded_text[end:end+1] == '\n' or end == len(decoded_text)) and start_byte + skipped_bom + len(selected.encode(encoding)) < info.st_size:
                    selected = selected[:-1]
                content = selected.replace('\r\n', '\n').replace('\r', '\n')
                next_byte = start_byte + skipped_bom + len(selected.encode(encoding))
                truncated = next_byte < info.st_size
                line_count = count_text_lines(content)
                start_line = -1 if byte_mode else start
                result = dict(success=True, file_path=absolute, total_bytes=info.st_size, total_lines=total_lines, start_line=start_line, end_line=-1 if byte_mode else start + line_count - 1, content=content, truncated=truncated, type='text', encoding=encoding_name, file_version=version, start_byte=start_byte)
                if truncated: result['next_byte_offset'] = next_byte
                if truncated and not byte_mode and selected.endswith('\n'): result['next_offset'] = start + line_count
                if sha256: result['sha256'] = sha256
                return result
            # 与 JSON.stringify 相同的紧凑 UTF-8 JSON 大小，包含版本/路径/游标及转义。
            def packet_bytes(result):
                return len(json.dumps(result, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
            low, high = 0, len(text)
            while low < high:
                middle = (low + high + 1) // 2
                if packet_bytes(packet(middle)) <= MAX_WINDOW: low = middle
                else: high = middle - 1
            result = packet(low)
            if packet_bytes(result) > MAX_WINDOW or (not result['content'] and result['truncated']): fail('internal_error', 'File page metadata exhausted the result budget')
            if version != info_version(os.fstat(stream.fileno())): fail('file_changed', 'File changed while reading')
            return result
    if action == 'write':
        content = data['content'].encode('utf-8')
        if len(content) > MAX_WRITE: fail('content_too_large', 'Write exceeds 1 MiB')
        previous_version = current_version(value)
        if previous_version is not None and not data.get('overwrite', False): fail('file_exists', 'File already exists; use overwrite=true')
        if previous_version is not None and (not data.get('expected_version') or data['expected_version'] != previous_version): changed_file()
        if previous_version is None and data.get('expected_version'): changed_file()
        overwritten, committed_version = write_atomic(value, content, data.get('overwrite', False), None if previous_version else 'missing', previous_version)
        return dict(success=True, file_path=absolute, bytes_written=len(content), lines_written=len(data['content'].splitlines()), overwritten=overwritten, timestamp=datetime.datetime.now(datetime.timezone.utc).isoformat(), file_version=committed_version, sha256=hashlib.sha256(content).hexdigest())
    previous_version = current_version(value)
    if not data.get('expected_version') or data['expected_version'] != previous_version: changed_file()
    original = read_bytes(value)
    if current_version(value) != previous_version: changed_file()
    previous_sha = hashlib.sha256(original).hexdigest()
    _, encoding, bom_size = text_encoding(original)
    if encoding == 'utf-8' and b'\x00' in original: fail('binary_file', 'Cannot edit binary content')
    text = original[bom_size:].decode(encoding)
    edits = data['edits']
    if not edits: fail('no_edits', 'edits must not be empty')
    if len(edits) > 10: fail('too_many_edits', 'At most ten edits')
    regions, details = [], []
    for index, edit in enumerate(edits):
        old, new = edit['old_text'], edit['new_text']
        if not old or len(old) > 10000 or len(new) > 50000: fail('edit_too_large', 'Invalid edit size')
        count, position = 0, 0
        while True:
            position = text.find(old, position)
            if position < 0: break
            count += 1
            position += 1
        if count != 1: fail('duplicate_match' if count else 'not_found', 'Each old_text must match exactly once')
        begin = text.index(old)
        regions.append((begin, begin + len(old), new))
        details.append(dict(index=index, status='applied', match_count=1, line_start=text[:begin].count('\n')))
    regions.sort()
    if any(regions[index][1] > regions[index + 1][0] for index in range(len(regions) - 1)): fail('overlapping_edits', 'Edit regions overlap')
    for begin, end, new in reversed(regions): text = text[:begin] + new + text[end:]
    content = original[:bom_size] + text.encode(encoding)
    if len(content) > MAX_FILE: fail('content_too_large', 'Edited file exceeds 64 MiB')
    _, committed_version = write_atomic(value, content, True, previous_sha, previous_version)
    return dict(success=True, file_path=absolute, applied=len(edits), details=details, new_total_lines=len(text.splitlines()), file_version=committed_version, previous_sha256=previous_sha, sha256=hashlib.sha256(content).hexdigest())

def search_action():
    action, data = arguments['action'], arguments['input']
    value = relative(data.get('path', '.'))
    limit = min(2000, max(1, int(data.get('max_results', 200))))
    descriptor, name = parent(value)
    results, scanned, output_bytes, truncated = [], 0, 0, False
    directory = None
    try:
        info = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
        if stat.S_ISDIR(info.st_mode):
            directory = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
            os.fchdir(directory)
            candidate_command = ['rg', '--files', '--hidden', '--null']
            if action == 'find': candidate_command.extend(['-g', data['pattern']])
            else:
                for pattern in data.get('glob', []): candidate_command.extend(['-g', pattern])
            candidate_command.extend(['--', '.'])
            process = subprocess.Popen(candidate_command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            try:
                pending = b''
                candidates = []
                candidate_bytes = 0
                while True:
                    chunk = process.stdout.read(16384)
                    if not chunk: break
                    pending += chunk
                    candidate_bytes += len(chunk)
                    if candidate_bytes > 2 * 1024 * 1024:
                        truncated = True
                        process.kill()
                        break
                    parts = pending.split(b'\x00')
                    pending = parts.pop()
                    candidates.extend(parts)
                process.wait()
                if process.returncode not in [0, 1] and not truncated: fail('search_failed', 'ripgrep file discovery failed')
            finally:
                if process.poll() is None: process.kill()
                process.wait()
            candidates = [os.path.normpath(os.path.join(value, item.decode('utf-8'))) for item in candidates]
        elif stat.S_ISREG(info.st_mode) and action == 'grep': candidates = [value]
        else: fail('not_a_directory', 'Search path must be a directory')
        os.fchdir(root_fd)
        for candidate in candidates:
            # rg 只发现名称；真正读取使用 rooted openat，拒绝搜索期间被替换的越界符号链接。
            try:
                with open_file(candidate) as stream:
                    file_size = os.fstat(stream.fileno()).st_size
                    if action == 'find':
                        results.append(candidate)
                        if len(results) > limit:
                            truncated = True
                            break
                        continue
                    if file_size > MAX_FILE: continue
                    command = ['rg', '--json', '--max-count', str(limit), '--max-columns', '4096']
                    if not data.get('case_sensitive', False): command.append('-i')
                    if data.get('literal', True): command.append('-F')
                    command.extend(['--', data['query'], '-'])
                    # 已校验的描述符直接作为 rg stdin，不按名称再次打开项目文件。
                    search = subprocess.Popen(command, stdin=stream, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
                    scanned += 1
                    try:
                        while True:
                            line = search.stdout.readline(2 * 1024 * 1024 + 1)
                            if not line: break
                            output_bytes += len(line)
                            if output_bytes > 2 * 1024 * 1024:
                                truncated = True
                                break
                            record = json.loads(line)
                            if record['type'] != 'match': continue
                            item = record['data']
                            for match in item['submatches']:
                                results.append(dict(file_path=candidate, line_number=item['line_number'], column=match['start'] + 1, text=item['lines']['text'].rstrip('\n')[:4096], match_text=match['match'].get('text', '')[:4096], line_truncated=len(item['lines']['text']) > 4096))
                                if len(results) > limit:
                                    truncated = True
                                    break
                            if truncated: break
                        if truncated: search.kill()
                        search.wait()
                        if search.returncode not in [0, 1] and not truncated: fail('invalid_pattern', 'ripgrep rejected the query')
                    finally:
                        if search.poll() is None: search.kill()
                        search.wait()
                    if truncated: break
            except (FileNotFoundError, PermissionError): continue
    finally:
        os.close(descriptor)
        if directory is not None: os.close(directory)
    base = dict(success=True, root_path=root, search_path=os.path.join(root, value), match_count=min(limit, len(results)), truncated=truncated)
    if action == 'find': base.update(pattern=data['pattern'], files=sorted(results[:limit]))
    else: base.update(query=data['query'], matches=results[:limit], files_searched=scanned)
    return base

def dispatch():
    value = arguments.get('path', '.')
    if operation == 'validate':
        if sys.version_info < (3, 8): fail('internal_error', 'SSH Workspace needs Python 3.8+; run SSH Workspace dependency initialization')
        if sys.platform not in ['linux', 'darwin']: fail('internal_error', 'Only Linux/macOS SSH hosts are supported')
        if shutil.which('ps') is None: fail('internal_error', 'SSH Workspace needs POSIX ps for process cleanup; run SSH Workspace dependency initialization')
        if shutil.which('rg') is None: fail('rg_unavailable', 'SSH Workspace needs ripgrep (rg); run SSH Workspace dependency initialization')
        if not os.access(root, os.R_OK | os.X_OK): fail('permission_denied', 'Remote directory is not readable')
        return dict(root_path=root, platform=sys.platform, env={key: os.environ[key] for key in ['HOME', 'PATH', 'SHELL', 'LANG', 'USER', 'TMPDIR'] if key in os.environ})
    if operation == 'canonical_path': return os.path.join(root, relative(value))
    if operation == 'file_action': return file_action()
    if operation == 'search_action': return search_action()
    if operation == 'media':
        with open_file(value) as stream:
            info = os.fstat(stream.fileno())
            version = '%s:%s:%s:%s:%s' % (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
            if version != arguments['expected_version']: fail('file_changed', 'Media changed before content capture')
            if info.st_size > 2 * 1024 * 1024: fail('media_too_large', 'Media exceeds 2 MiB')
            content = stream.read(2 * 1024 * 1024 + 1)
            after = os.fstat(stream.fileno())
            if len(content) > 2 * 1024 * 1024 or (info.st_size, info.st_mtime_ns, info.st_ctime_ns) != (after.st_size, after.st_mtime_ns, after.st_ctime_ns): fail('file_changed', 'Media changed during capture')
            return base64.b64encode(content).decode('ascii')
    if operation == 'stat': return metadata(value)
    if operation == 'read': return base64.b64encode(read_bytes(value)).decode('ascii')
    if operation == 'read_bounded':
        maximum = arguments.get('max_bytes')
        if not isinstance(maximum, int) or maximum < 1 or maximum > 8 * 1024 * 1024: fail('invalid_path', 'Invalid resource budget')
        with open_file(value) as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > maximum: fail('file_too_large', 'Resource is not a bounded regular file')
            content = stream.read(maximum + 1)
            if len(content) != info.st_size or len(content) > maximum: fail('file_changed', 'Resource changed during reading')
            return base64.b64encode(content).decode('ascii')
    if operation == 'list':
        descriptor, name = parent(value)
        try:
            directory = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
            try:
                result = []
                for item in os.scandir(directory):
                    if len(result) >= 10000: fail('file_too_large', 'Directory exceeds 10000 entries')
                    info = item.stat(follow_symlinks=False)
                    if stat.S_ISLNK(info.st_mode): continue
                    result.append(dict(name=item.name, is_directory=stat.S_ISDIR(info.st_mode), is_file=stat.S_ISREG(info.st_mode), size=info.st_size, modified_at=info.st_mtime * 1000))
                return result
            finally: os.close(directory)
        finally: os.close(descriptor)
    if operation == 'mkdir':
        descriptor, name = parent(os.path.join(value, '.downcity-directory-marker'), True)
        os.close(descriptor)
        return None
    if operation == 'write':
        content = base64.b64decode(arguments['content'])
        if len(content) > MAX_FILE: fail('content_too_large', 'Write exceeds 64 MiB')
        write_atomic(value, content)
        return None
    if operation == 'append':
        try:
            original = read_bytes(value)
            expected = hashlib.sha256(original).hexdigest()
        except FileNotFoundError:
            original = b''
            expected = 'missing'
        content = original + base64.b64decode(arguments['content'])
        if len(content) > MAX_FILE: fail('content_too_large', 'Append exceeds 64 MiB')
        write_atomic(value, content, True, expected)
        return None
    if operation == 'remove':
        descriptor, name = parent(value)
        try:
            if name == '.': fail('invalid_path', 'Cannot delete Workspace root')
            try: remove_entry(descriptor, name)
            except FileNotFoundError: pass
        finally: os.close(descriptor)
        return None
    if operation == 'move':
        source_fd, source_name = parent(value)
        target_fd, target_name = parent(arguments['target'])
        try:
            if source_name == '.' or target_name == '.': fail('invalid_path', 'Cannot move Workspace root')
            try:
                os.stat(target_name, dir_fd=target_fd, follow_symlinks=False)
                fail('file_exists', 'Move target exists')
            except FileNotFoundError: pass
            # 内核原子 no-replace；不能用先检查再 rename 的窗口覆盖外部新文件。
            library = ctypes.CDLL(None, use_errno=True)
            if sys.platform == 'linux':
                rename = library.renameat2
                flag = 1
            else:
                rename = library.renameatx_np
                flag = 4
            rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
            rename.restype = ctypes.c_int
            if rename(source_fd, os.fsencode(source_name), target_fd, os.fsencode(target_name), flag) != 0:
                error = ctypes.get_errno()
                raise OSError(error, os.strerror(error))
        finally:
            os.close(source_fd)
            os.close(target_fd)
        return None
    fail('internal_error', 'Unknown remote operation')

def cancel_request(*unused):
    raise InterruptedError('SSH channel closed; operation result may be unknown')
signal.signal(signal.SIGHUP, cancel_request)
signal.signal(signal.SIGTERM, cancel_request)

try:
    result = dispatch()
    print(json.dumps({'ok': True, 'result': result}, ensure_ascii=True))
except Exception as error:
    code = 'internal_error'
    if isinstance(error, FileNotFoundError): code = 'file_not_found'
    elif isinstance(error, FileExistsError): code = 'file_exists'
    elif isinstance(error, OSError) and error.errno == errno.ELOOP: code = 'sandbox_denied'
    elif isinstance(error, PermissionError): code = 'permission_denied'
    elif isinstance(error, UnicodeError): code = 'encoding_error'
    elif isinstance(error, ValueError): code = str(error).split(':', 1)[0]
    print(json.dumps({'ok': False, 'code': code, 'message': str(error)}, ensure_ascii=True))
finally: os.close(root_fd)
`;

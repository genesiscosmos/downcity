// Windows 本机连接仅接受当前数据根对应的命名管道。实例密钥目录必须由当前用户独占。
package city

import (
	"context"
	"errors"
	"github.com/Microsoft/go-winio"
	"golang.org/x/sys/windows"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"time"
	"unsafe"
)

func (h *host) dial_endpoint(ctx context.Context) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	conn, err := winio.DialPipeContext(ctx, h.Endpoint)
	if err != nil {
		return nil, err
	}
	// 每次连接均要求管道服务进程与登记宿主一致。
	file, ok := conn.(interface{ Fd() uintptr })
	var pid uint32
	if !ok || windows.GetNamedPipeServerProcessId(windows.Handle(file.Fd()), &pid) != nil || int(pid) != h.PID {
		conn.Close()
		return nil, errors.New("unexpected management host")
	}
	return conn, nil
}
func verify_endpoint(h *host, root string) error {
	if !regexp.MustCompile(`^[a-zA-Z0-9-]{8,128}$`).MatchString(h.Instance) || h.Endpoint != `\\.\pipe\downcity-`+h.Root[:24]+"-"+h.Instance {
		return errors.New("unexpected management pipe")
	}
	dir := filepath.Join(root, "runtimes", "city", "management-auth")
	path := filepath.Join(dir, h.Instance+".key")
	denied := errors.New("cannot verify private management directory")
	for _, p := range []string{dir, path} {
		info, err := os.Lstat(p)
		if err != nil {
			return denied
		}
		ptr, err := windows.UTF16PtrFromString(p)
		if err != nil {
			return denied
		}
		flags, err := windows.GetFileAttributes(ptr)
		if err != nil || flags&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0 || (p == dir && !info.IsDir()) || (p == path && (!info.Mode().IsRegular() || info.Size() != 32)) {
			return denied
		}
	}
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		return denied
	}
	sd, err := windows.GetNamedSecurityInfo(dir, windows.SE_FILE_OBJECT, windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		return denied
	}
	owner, _, err := sd.Owner()
	if err != nil || owner == nil || !owner.Equals(user.User.Sid) {
		return denied
	}
	control, _, err := sd.Control()
	if err != nil || control&windows.SE_DACL_PROTECTED == 0 {
		return denied
	}
	acl, _, err := sd.DACL()
	if err != nil || acl == nil || acl.AceCount != 1 {
		return denied
	}
	// ACCESS_ALLOWED_ACE 的 SidStart 是变长 SID 的首个 DWORD。
	var ace *windows.ACCESS_ALLOWED_ACE
	if windows.GetAce(acl, 0, &ace) != nil || ace == nil || ace.Header.AceType != windows.ACCESS_ALLOWED_ACE_TYPE || ace.Mask != 0x1f01ff || !(*windows.SID)(unsafe.Pointer(&ace.SidStart)).Equals(user.User.Sid) {
		return denied
	}
	key, err := os.ReadFile(path)
	if err != nil || len(key) != 32 {
		return denied
	}
	h.key = key
	return nil
}

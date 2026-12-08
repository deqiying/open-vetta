package main

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

type fakeMachine struct {
	files map[string]string
	env   map[string]string
	home  string
}

func (m fakeMachine) host(goos string, self string) host {
	return host{
		goos:   goos,
		self:   self,
		getenv: func(key string) string { return m.env[key] },
		homeDir: func() (string, error) {
			if m.home == "" {
				return "", errors.New("no home")
			}
			return m.home, nil
		},
		isFile: func(path string) bool {
			_, ok := m.files[filepath.Clean(path)]
			return ok
		},
		readFile: func(path string) ([]byte, error) {
			content, ok := m.files[filepath.Clean(path)]
			if !ok {
				return nil, os.ErrNotExist
			}
			return []byte(content), nil
		},
	}
}

func p(parts ...string) string { return filepath.Join(parts...) }

func windowsInstall(root string) map[string]string {
	resources := p(root, "versions", "0.6.53", "resources")
	return map[string]string{
		p(resources, "cli-app", "bin", "win32-x64", "vetta.exe"): "",
		p(resources, "coding-agent", "dist", "vetta-cli.mjs"):    "",
		p(root, "versions", "0.6.53", "Vetta.exe"):               "",
		p(root, "Vetta.exe"):                                     "stable launcher, not Electron",
	}
}

func TestResolvesThePackagedLayoutFromTheLauncherItself(t *testing.T) {
	root := p("C:", "Program Files", "Vetta")
	machine := fakeMachine{files: windowsInstall(root)}
	resources := p(root, "versions", "0.6.53", "resources")
	plan, err := resolveLaunchPlan(machine.host("windows", p(resources, "cli-app", "bin", "win32-x64", "vetta.exe")))
	if err != nil {
		t.Fatal(err)
	}
	want := launchPlan{
		electron:   p(root, "versions", "0.6.53", "Vetta.exe"),
		entry:      p(resources, "coding-agent", "dist", "vetta-cli.mjs"),
		packageDir: p(resources, "coding-agent"),
	}
	if plan != want {
		t.Fatalf("plan = %#v, want %#v", plan, want)
	}
}

func TestDerivesTheElectronExecutablePerPlatform(t *testing.T) {
	cases := map[string]struct{ resources, electron string }{
		"darwin":  {p("/Applications", "Vetta.app", "Contents", "Resources"), p("/Applications", "Vetta.app", "Contents", "MacOS", "Vetta")},
		"linux":   {p("/opt", "Vetta", "resources"), p("/opt", "Vetta", "Vetta")},
		"windows": {p("C:", "Vetta", "resources"), p("C:", "Vetta", "Vetta.exe")},
	}
	for goos, layout := range cases {
		if got := electronForResources(goos, layout.resources); got != layout.electron {
			t.Errorf("%s: electron = %s, want %s", goos, got, layout.electron)
		}
	}
}

func TestCopiedLauncherFollowsTheOriginalAdvertisedByDesktop(t *testing.T) {
	root := p("C:", "Vetta")
	original := p(root, "versions", "0.6.53", "resources", "cli-app", "bin", "win32-x64", "vetta.exe")
	copied := p("C:", "Users", "me", ".vetta", "agent", "bin", "vetta.exe")

	viaEnv := fakeMachine{files: windowsInstall(root), env: map[string]string{"VETTA_CLI_APP_PATH": original}}
	plan, err := resolveLaunchPlan(viaEnv.host("windows", copied))
	if err != nil || plan.electron != p(root, "versions", "0.6.53", "Vetta.exe") {
		t.Fatalf("env fallback: plan=%#v err=%v", plan, err)
	}

	// A user terminal has no Desktop environment: read the paths Desktop persisted.
	files := windowsInstall(root)
	files[p("C:", "Users", "me", ".vetta", "desktop-config.json")] = `{"vettaCliAppPath":` + jsonString(original) + `}`
	viaConfig := fakeMachine{files: files, home: p("C:", "Users", "me")}
	plan, err = resolveLaunchPlan(viaConfig.host("windows", copied))
	if err != nil || plan.entry != p(root, "versions", "0.6.53", "resources", "coding-agent", "dist", "vetta-cli.mjs") {
		t.Fatalf("config fallback: plan=%#v err=%v", plan, err)
	}
}

func TestHonoursVettaHomeAndConfigDirOverrides(t *testing.T) {
	root := p("/opt", "Vetta")
	original := p(root, "resources", "cli-app", "bin", "linux-x64", "vetta")
	files := map[string]string{
		p(root, "resources", "coding-agent", "dist", "vetta-cli.mjs"): "",
		p(root, "Vetta"): "",
		p("/data", "vetta", "desktop-config.json"):            `{"vettaCliAppPath":` + jsonString(original) + `}`,
		p("/home", "me", ".vetta-dev", "desktop-config.json"): `{"vettaCliAppPath":` + jsonString(original) + `}`,
	}
	for name, env := range map[string]map[string]string{
		"VETTA_HOME":       {"VETTA_HOME": p("/data", "vetta")},
		"VETTA_CONFIG_DIR": {"VETTA_CONFIG_DIR": ".vetta-dev"},
	} {
		machine := fakeMachine{files: files, env: env, home: p("/home", "me")}
		if _, err := resolveLaunchPlan(machine.host("linux", p("/tmp", "sandbox-bin", "vetta"))); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestFallsBackToTheAdvertisedElectronWhenTheLayoutLacksIt(t *testing.T) {
	resources := p("/tmp", ".mount_vetta", "resources")
	files := map[string]string{
		p(resources, "coding-agent", "dist", "vetta-cli.mjs"): "",
		p("/opt", "Vetta", "Vetta"):                           "",
	}
	machine := fakeMachine{files: files, env: map[string]string{"VETTA_DESKTOP_EXE": p("/opt", "Vetta", "Vetta")}}
	plan, err := resolveLaunchPlan(machine.host("linux", p(resources, "cli-app", "bin", "linux-x64", "vetta")))
	if err != nil || plan.electron != p("/opt", "Vetta", "Vetta") {
		t.Fatalf("plan=%#v err=%v", plan, err)
	}
}

func TestReportsAMissingAppInsteadOfGuessing(t *testing.T) {
	machine := fakeMachine{files: map[string]string{}, home: p("/home", "me")}
	_, err := resolveLaunchPlan(machine.host("linux", p("/usr", "local", "bin", "vetta")))
	if !errors.Is(err, errNotFound) {
		t.Fatalf("err = %v, want errNotFound", err)
	}
}

func TestChildEnvironmentRunsElectronAsNode(t *testing.T) {
	plan := launchPlan{packageDir: p("/opt", "Vetta", "resources", "coding-agent")}
	env := childEnvironment([]string{"PATH=/bin", "ELECTRON_RUN_AS_NODE=", "TERM=xterm"}, plan)
	want := []string{"PATH=/bin", "TERM=xterm", "ELECTRON_RUN_AS_NODE=1", "VETTA_PACKAGE_DIR=" + plan.packageDir}
	if !slices.Equal(env, want) {
		t.Fatalf("env = %q, want %q", env, want)
	}

	explicit := childEnvironment([]string{"VETTA_PACKAGE_DIR=/custom"}, plan)
	if !slices.Equal(explicit, []string{"VETTA_PACKAGE_DIR=/custom", "ELECTRON_RUN_AS_NODE=1"}) {
		t.Fatalf("explicit package dir overridden: %q", explicit)
	}
}

func jsonString(value string) string {
	return `"` + strings.ReplaceAll(value, `\`, `\\`) + `"`
}

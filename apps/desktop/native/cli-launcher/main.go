// Command vetta is the packaged Desktop `vetta` CLI: a small native launcher
// that runs the bundled JavaScript CLI on Electron's embedded Node runtime.
package main

import (
	"fmt"
	"os"
	"runtime"
)

func main() {
	plan, err := resolveLaunchPlan(defaultHost(runtime.GOOS))
	if err != nil {
		fmt.Fprintln(os.Stderr, "vetta:", err)
		os.Exit(1)
	}
	args := append([]string{plan.entry}, os.Args[1:]...)
	os.Exit(run(plan.electron, args, childEnvironment(os.Environ(), plan)))
}

// SPDX-License-Identifier: AGPL-3.0-or-later

// Command testhost serves a local demo with the standard library's HTTP range support.
package main

import (
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"time"
)

func main() {
	dir := flag.String("dir", "dist", "directory to serve")
	port := flag.Int("port", 8080, "loopback port (0 chooses a free port)")
	flag.Parse()
	if info, err := os.Stat(*dir); err != nil || !info.IsDir() {
		log.Fatalf("missing directory %q", *dir)
	}
	listener, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(*port)))
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("http://%s/\n", listener.Addr())
	server := http.Server{Handler: http.FileServer(http.Dir(*dir)), ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.Serve(listener))
}

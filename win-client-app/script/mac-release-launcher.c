// The app's executable: starts the installer with the Node.js runtime bundled beside it.
#include <libgen.h>
#include <mach-o/dyld.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/param.h>
#include <unistd.h>

int main(void) {
    char executable[MAXPATHLEN], node[MAXPATHLEN], start[MAXPATHLEN];
    uint32_t size = sizeof(executable);
    if (_NSGetExecutablePath(executable, &size) != 0) return 1;
    const char *contents = dirname(dirname(executable));
    snprintf(node, sizeof(node), "%s/Resources/runtime/node/node", contents);
    snprintf(start, sizeof(start), "%s/Resources/runtime/mac-release-start.js", contents);
    execl(node, node, start, (char *)NULL);
    perror("Entropia Flow could not start");
    return 1;
}

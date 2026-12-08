on run argv
  set mountPath to item 1 of argv
  set appName to item 2 of argv
  tell application "Finder"
    set imageFolder to POSIX file mountPath as alias
    open imageFolder
    delay 1
    set imageWindow to container window of imageFolder
    set windowTarget to POSIX path of (target of imageWindow as alias)
    set resolvedMount to POSIX path of (POSIX file mountPath as alias)
    if resolvedMount does not end with "/" then set resolvedMount to resolvedMount & "/"
    if windowTarget does not end with "/" then set windowTarget to windowTarget & "/"
    if windowTarget does not start with resolvedMount then error "Finder opened a different disk."
    set current view of imageWindow to icon view
    set toolbar visible of imageWindow to false
    set statusbar visible of imageWindow to false
    set bounds of imageWindow to {180, 100, 820, 522}
    set viewOptions to icon view options of imageWindow
    set arrangement of viewOptions to not arranged
    set icon size of viewOptions to 96
    set text size of viewOptions to 13
    set position of every item of imageFolder to {980, 120}
    set background picture of viewOptions to (POSIX file (mountPath & "/.background/background.png") as alias)
    set position of item appName of imageFolder to {102, 152}
    set position of item "Applications" of imageFolder to {450, 155}
    update imageFolder without registering applications
    delay 2
    close imageWindow
  end tell
  delay 1
end run

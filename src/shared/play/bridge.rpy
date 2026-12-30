# The Play view's end inside the game (src/shared/lib/play.ts puts it into the game in the browser; it's never written to
# the story folder). It does what the app asks: start at a line, go to the main menu, or stop.
# (Names must not start with two underscores: Ren'Py renames those, even inside strings.)

python early:
    import emscripten as web_play_js

    # what Ren'Py gets later (sounds) comes from the story folder, too
    web_play_js.run_script("RenPyWeb.dl_new = playFetch")

    # a picture that can't be read: a single clear pixel
    web_play_nothing = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="

    def web_play_open(name):
        """The game's images, read when they're opened: without this Ren'Py would show stand-ins first. While the game
        loads also sounds: it looks into a file to see if Git LFS has downloaded it, and brings its own stand-ins for
        images if not (core/assets.rpy). It gets what Git LFS left there then, as outside the browser."""
        import base64, io, json
        about = renpy.loader.remote_files.get(name)
        loads = renpy.is_init_phase()
        if about is None or not (loads or about["type"] == "image"):
            return None
        got = web_play_js.run_script_int("playLoad({}, '/play_media')".format(json.dumps(name)))
        if got == 0 and about["type"] != "image":
            return None
        if got == 0 or (got == 2 and not loads and not renpy.config.missing_image_callback):
            return io.BytesIO(base64.b64decode(web_play_nothing))
        with open("/play_media", "rb") as f:
            return io.BytesIO(f.read())

    renpy.loader.file_open_callbacks.insert(0, web_play_open)

    def web_play_folders():
        """Sounds are left to Ren'Py, which gets them while the game goes on; it needs their folders to be there."""
        import os
        for name, about in renpy.loader.remote_files.items():
            if about["type"] == "music":
                os.makedirs(os.path.dirname(os.path.join(renpy.config.gamedir, name)), exist_ok=True)

init 1000 python:
    config.developer = True
    web_play_folders()

    def web_play_begin(self, begin=renpy.display.core.Interface.start):
        """Before the window opens: everything is loaded, and nothing is on the screen or in the speakers yet. The frame
        writes the engine's memory down here (`playSnapshot`), and the next start goes on from here instead of from
        the beginning."""
        if not renpy.session.get("play_begun"):
            renpy.session["play_begun"] = True
            # noted before, or the snapshot's settings would count as newer than the saved ones
            renpy.persistent.find_changes()
            web_play_js.run_script("playSnapshot()")
            web_play_js.sleep(1)
            web_play_wake()
        begin(self)

    renpy.display.core.Interface.start = web_play_begin

    def web_play_wake():
        """From here on it's this start's own: what the snapshot can't know is read again."""
        import json, random
        random.seed()
        renpy.random.seed()
        # saves and settings changed since
        renpy.loadsave.location.scan()
        renpy.persistent.check_update()
        # Ren'Py hands the settings around as one object, so they go into that one
        settings = renpy.game.preferences
        vars(settings).update(vars(persistent._preferences))
        persistent._preferences = settings
        # told where to start already: straight there, without the main menu first
        asked = web_play_js.run_script_string("playTake()")
        if asked:
            renpy.audio.audio.init()
            web_play_do(json.loads(asked))

    def web_play_tell(**msg):
        import json
        web_play_js.run_script("tell({})".format(json.dumps(msg)))

    def web_play_where():
        """The scene file and line the game is at: ("scenes/x.rpy", 12)."""
        import re
        name, line = renpy.get_filename_line()
        name = re.sub(r"^/*game/(web_play/\d+/)?", "", name)
        return re.sub(r"\.rpyc$", ".rpy", name), line

    def web_play_tick():
        import json
        # first: with it the frame tells the app that the command before is done, and `at` is about that one
        asked = web_play_js.run_script_string("playTake()")
        if asked:
            web_play_do(json.loads(asked))
        here = web_play_where()
        # (this file: the view is closed; failed: the app shows why, not the place it's still at)
        if renpy.session.get("play_at") != here and here[0] != "web_play_bridge.rpy" and not renpy.session.get("play_failed"):
            renpy.session["play_at"] = here
            web_play_tell(type="at", path=here[0], line=here[1])
        web_play_picture()

    def web_play_picture():
        """Asked for (`picture`): the main menu as a picture, once it has been there for a second, so it has faded in.
        The app shows it while the next start loads."""
        import time
        if not renpy.session.get("play_picture"):
            return
        if not renpy.get_screen("main_menu") or renpy.get_screen("confirm"):
            renpy.session["play_menu_since"] = None
            return
        since = renpy.session.get("play_menu_since")
        if since is None:
            renpy.session["play_menu_since"] = time.time()
        elif time.time() - since > 1:
            renpy.session["play_picture"] = False
            data = renpy.screenshot_to_bytes(None)
            if data:
                with open("/play_picture", "wb") as f:
                    f.write(data)
                web_play_js.run_script("playPicture('/play_picture')")

    def web_play_do(cmd):
        """`files`: scenes as they are now in the app, which replace the ones loaded before. `start`: the file and line
        to start at. `cache`: how many MB the pictures may take. `picture`: the app wants one of the main menu."""
        count = renpy.session.get("play_count", 0) + 1
        renpy.session["play_count"] = count
        renpy.session["play_picture"] = cmd.get("picture", False)
        renpy.session["play_menu_since"] = None
        if "cache" in cmd:
            config.image_cache_size_mb = cmd["cache"]
            renpy.display.im.cache.init()
        for path, text in cmd.get("files", {}).items():
            errors = ""
            try:
                if renpy.load_string(text, "game/web_play/{}/{}".format(count, path)) is None:
                    errors = "\n\n".join(renpy.get_parse_errors())
            except Exception as e:
                errors = "{}: {}".format(path, e)
            renpy.session["play_failed"] = bool(errors)
            if errors:
                web_play_tell(type="error", text=errors.replace("game/web_play/{}/".format(count), ""))
                return
        for channel in renpy.audio.audio.all_channels:
            channel.fadeout(0)
        renpy.session["play_at"] = None
        start = cmd.get("start")
        if start:
            renpy.session["play_start"] = ("game/web_play/{}/{}".format(count, start["path"]), start["line"])
            renpy.full_restart(transition=None, label="web_play_start")
        elif cmd.get("stop"):
            renpy.save_persistent()
            renpy.full_restart(transition=None, label="web_play_stopped")
        else:
            renpy.full_restart(transition=None)

    def web_play_rest():
        """The view is closed: only looks for the next command now and then, which takes next to no computing time."""
        import json
        while True:
            asked = web_play_js.run_script_string("playTake()")
            if asked:
                web_play_do(json.loads(asked))
            web_play_js.sleep(50)

    def web_play_quit(*args, quit=renpy.exports.quit, **kwargs):
        """Quit, in the game's menus, closes the view. The game stays as it is until the app says stop, as with Esc."""
        try:
            quit(*args, **kwargs)
        except renpy.game.QuitException:
            web_play_tell(type="close")
            web_play_rest()

    renpy.exports.quit = store.renpy.quit = web_play_quit

    # Python lines before the start line set up the scene (who narrates, the date …) and run too, except these: they
    # wait for the player, or end the game.
    web_play_skip = ("renpy.quit", "renpy.pause", "renpy.screenshot", "renpy.input", "renpy.call", "renpy.jump", "pc_play")

    def web_play_runs(node):
        ast = renpy.ast
        if isinstance(node, ast.Python):
            return not any(i in node.code.source for i in web_play_skip)
        if isinstance(node, (ast.UserStatement, ast.PostUserStatement)):
            return True
        return node.warp

    def web_play_warp():
        """Goes to the start line with everything before it in the file done, as if it had been played: Ren'Py's own
        warp, but with the lines it leaves out (Python, the phone and its chats). Nothing waits for the player on the
        way, read before or not."""
        path, line = renpy.session.pop("play_start")
        # above the first statement (the scene's header): from the top
        line = max(line, min([n.linenumber for n in renpy.game.script.namemap.values() if n.filename == path], default=1))
        prefs = renpy.game.preferences
        run = renpy.warp.reconstruct
        no_wait = lambda *args, **kwargs: None
        # Only this file: story days jump to the next one, so warp would play all the days before, too.
        here = lambda nodes: run([n for n in nodes if n.filename == path])
        changes = [
            (renpy.ast.Node, "can_warp", web_play_runs),
            (renpy.ast.UserStatement, "can_warp", web_play_runs),
            (renpy.warp, "reconstruct", here),
            (renpy.config, "warp_limit", 100000),
            (prefs, "skip_unseen", True),
            (renpy.ui, "interact", no_wait),
            (renpy.exports, "call_screen", no_wait),
            (store.renpy, "call_screen", no_wait),
        ]
        before = [getattr(o, k) for o, k, v in changes]
        for o, k, v in changes:
            setattr(o, k, v)
        renpy.warp.warp_spec = "{}:{}".format(path, line)
        try:
            renpy.warp.warp()
        finally:
            for (o, k, v), old in zip(changes, before):
                setattr(o, k, old)

    config.periodic_callbacks.append(web_play_tick)

label web_play_start:
    scene black
    $ web_play_warp()
    return

# The view is closed: nothing shows, nothing plays, until the next command.
label web_play_stopped:
    scene black
    $ quick_menu = False
    $ renpy.pause(0.2, hard=True)
    $ web_play_rest()

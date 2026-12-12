from __future__ import annotations

import time

from marimo._runtime.commands import DeleteCellCommand
from marimo._runtime.runtime import Kernel
from tests._messaging.mocks import MockStream
from tests.conftest import ExecReqProvider


# Doesn't work with strict kernel ...
async def test_thread_set_global(k: Kernel, exec_req: ExecReqProvider) -> None:
    """Test that a thread starts and runs."""

    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                value = 0
                def target():
                    global value
                    value = 1
                """
            ),
            exec_req.get("t = mo.Thread(target=target); t.start(); t.join()"),
        ]
    )

    # thread run should be basically instantaneous, but sleep just in case ...
    assert not k.errors
    time.sleep(0.01)  # noqa: ASYNC251
    assert k.globals["value"] == 1


async def test_thread_has_own_stream(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """Test that a thread starts, runs, has its own stream."""

    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get("ctx_main = mo._runtime.context.get_context()"),
            exec_req.get(
                """
                cell_id = ctx_main.stream.cell_id
                thread_ctx = None
                def target():
                    global thread_ctx
                    thread_ctx = mo._runtime.context.get_context()
                t = mo.Thread(target=target); t.start(); t.join()
                """
            ),
        ]
    )

    # thread run should be basically instantaneous, but sleep just in case ...
    assert not k.errors
    time.sleep(0.01)  # noqa: ASYNC251
    # thread gets its own context
    assert k.globals["thread_ctx"] != k.globals["ctx_main"]
    stream = k.globals["thread_ctx"].stream
    assert stream.cell_id == k.globals["cell_id"]


async def test_thread_output_append(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """Test that a thread starts, runs, and appends to output."""

    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                stream = mo._runtime.context.get_context().stream
                thread_stream = None
                def target():
                    global thread_stream
                    import marimo as mo
                    mo.output.append("hello")
                    mo.output.append("world")
                    thread_stream = mo._runtime.context.get_context().stream
                t = mo.Thread(target=target); t.start(); t.join()
                """
            ),
        ]
    )

    # thread run should be basically instantaneous, but sleep just in case ...
    assert not k.errors
    time.sleep(0.01)  # noqa: ASYNC251
    # The main thread should not have any output, but the new thread should
    cell_notifications = MockStream(k.globals["stream"]).cell_notifications
    for m in cell_notifications:
        if m.output is not None:
            assert "hello" not in m.output.data
            assert "world" not in m.output.data
    thread_stream_cell_notifications = MockStream(
        k.globals["thread_stream"]
    ).cell_notifications
    assert "hello" in thread_stream_cell_notifications[0].output.data
    assert "world" in thread_stream_cell_notifications[1].output.data


async def test_thread_print(k: Kernel, exec_req: ExecReqProvider) -> None:
    """Test that a thread starts, runs, and prints."""

    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                stream = mo._runtime.context.get_context().stream
                thread_stream = None
                def target():
                    global thread_stream
                    import marimo as mo
                    print("hello")
                    print("world")
                    thread_stream = mo._runtime.context.get_context().stream
                t = mo.Thread(target=target); t.start(); t.join()
                """
            ),
        ]
    )

    # thread run should be basically instantaneous, but sleep just in case ...
    assert not k.errors
    time.sleep(0.01)  # noqa: ASYNC251
    # The main thread should not have any output, but the new thread should
    stream = MockStream(k.globals["stream"])
    for m in stream.operations:
        assert ("console" not in m) or not m["console"]

    thread_stream = MockStream(k.globals["thread_stream"])
    assert len(thread_stream.operations) == 2
    assert "hello" in thread_stream.operations[0]["console"]["data"]
    assert thread_stream.operations[0]["console"]["channel"] == "stdout"
    assert "world" in thread_stream.operations[1]["console"]["data"]
    assert thread_stream.operations[1]["console"]["channel"] == "stdout"


async def test_thread_should_exit_on_rerun(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """Test that a thread's exit event is set when cell lifecycle is disposed."""

    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                def target():
                    ...
                """
            ),
            er := exec_req.get(
                """
                thread = mo.Thread(target=target)
                thread.start()
                """
            ),
        ]
    )

    thread = k.globals["thread"]
    assert not thread.should_exit

    # rerunning the cell should trigger the cell lifecycle disposal and set its exit event
    await k.run([er])
    assert thread.should_exit


async def test_thread_should_not_exit_on_other_cell_run(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """Test that a thread's exit event is set when cell lifecycle is disposed."""

    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                def target():
                    ...
                """
            ),
            exec_req.get(
                """
                thread = mo.Thread(target=target)
                thread.start()
                """
            ),
            er := exec_req.get(
                """
                ...
                """
            ),
        ]
    )

    thread = k.globals["thread"]
    assert not thread.should_exit

    # rerunning a cell that is not related to the spawning cell should _not_
    # signal the thread to exit
    await k.run([er])
    assert not thread.should_exit


async def test_thread_should_exit_on_deletion(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """Test that a thread's exit event is set when cell lifecycle is disposed."""

    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                def target():
                    ...
                """
            ),
            er := exec_req.get(
                """
                thread = mo.Thread(target=target)
                thread.start()
                """
            ),
        ]
    )

    thread = k.globals["thread"]
    assert not thread.should_exit

    await k.delete_cell(DeleteCellCommand(er.cell_id))
    assert thread.should_exit


async def test_threads_share_output_list_with_parent(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """Test that mo.Threads share the parent's output list.

    Sharing ensures that accumulated_output is non-None after cell
    execution, so the post-execution hook doesn't wipe thread output.
    """

    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                output_ids = []
                def target():
                    import marimo as mo
                    ctx = mo._runtime.context.get_context()
                    output_ids.append(id(ctx.execution_context.output))
                    mo.output.append("from thread")
                """
            ),
            exec_req.get(
                """
                mo.output.append("some output")
                threads = [mo.Thread(target=target) for _ in range(3)]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join()
                """
            ),
        ]
    )

    assert not k.errors
    time.sleep(0.01)  # noqa: ASYNC251

    output_ids = k.globals["output_ids"]
    # All threads should share the same output list as the parent
    assert len(output_ids) == 3
    assert len(set(output_ids)) == 1, (
        "All threads should share the same output list, "
        f"but got ids: {output_ids}"
    )


async def test_print_is_builtin_without_threads(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """Without mo.Thread, `print` must be the builtin (e.g. for Numba)."""
    await k.run(
        [
            exec_req.get(
                """
                import builtins
                is_builtin = print is builtins.print
                """
            ),
        ]
    )
    assert not k.errors
    assert k.globals["is_builtin"] is True
    assert "print" not in k.globals


async def test_thread_does_not_clobber_user_print(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                def print(*args, **kwargs):
                    pass
                """
            ),
            exec_req.get("mo.Thread(target=lambda: None)"),
        ]
    )
    assert not k.errors
    assert k.globals["print"].__module__ == "__main__"


async def test_concurrent_thread_prints_are_isolated(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """Prints from concurrent threads go to their own spawning cell."""
    await k.run(
        [
            exec_req.get(
                """
                import threading
                import marimo as mo
                barrier = threading.Barrier(2)
                streams = {}
                def make_target(name):
                    def target():
                        streams[name] = mo._runtime.context.get_context().stream
                        barrier.wait()
                        for _ in range(5):
                            print(name)
                    return target
                """
            ),
            exec_req.get(
                "ta = mo.Thread(target=make_target('a')); ta.start()"
            ),
            exec_req.get(
                "tb = mo.Thread(target=make_target('b')); tb.start()"
            ),
            exec_req.get("ta.join(); tb.join()"),
        ]
    )
    assert not k.errors

    raw_a, raw_b = k.globals["streams"]["a"], k.globals["streams"]["b"]
    assert raw_a.cell_id != raw_b.cell_id
    stream_a, stream_b = MockStream(raw_a), MockStream(raw_b)
    for stream, name in ((stream_a, "a"), (stream_b, "b")):
        data = [
            m["console"]["data"] for m in stream.operations if m.get("console")
        ]
        assert data == [f"{name}\n"] * 5


async def test_thread_with_print_as_target(
    k: Kernel, exec_req: ExecReqProvider
) -> None:
    """`target=print` is evaluated before the override is installed."""
    await k.run(
        [
            exec_req.get("import marimo as mo"),
            exec_req.get(
                """
                t = mo.Thread(target=print, args=("hello",))
                t.start(); t.join()
                thread_stream = t._marimo_ctx.stream
                """
            ),
        ]
    )
    assert not k.errors

    data = [
        m["console"]["data"]
        for m in MockStream(k.globals["thread_stream"]).operations
        if m.get("console")
    ]
    assert data == ["hello\n"]

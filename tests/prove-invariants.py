"""Check the counterexample sets in invariants.md with the Integer Set Library."""

from ctypes import CDLL, c_char_p, c_int, c_void_p
from ctypes.util import find_library


def main() -> None:
    """Prove each integer obligation or print a witness and fail."""
    library = find_library("isl")
    if library is None:
        raise SystemExit("These proofs require the Integer Set Library (libisl).")
    isl = CDLL(library)
    for name, result, args in (
        ("isl_ctx_alloc", c_void_p, []),
        ("isl_ctx_free", None, [c_void_p]),
        ("isl_set_read_from_str", c_void_p, [c_void_p, c_char_p]),
        ("isl_set_is_empty", c_int, [c_void_p]),
        ("isl_set_free", c_void_p, [c_void_p]),
        ("isl_set_sample_point", c_void_p, [c_void_p]),
        ("isl_point_dump", None, [c_void_p]),
        ("isl_point_free", c_void_p, [c_void_p]),
    ):
        function = getattr(isl, name)
        function.restype = result
        function.argtypes = args

    obligations = {
        "capture starts empty": """
            { [cap] : cap >= 0 and min(cap, 0) != 0 }
        """,
        "capture preserves the prefix length after any chunk": """
            { [cap, seen, size, captured, take] :
                cap >= 0 and seen >= 0 and size >= 0 and captured = min(cap, seen)
                and take = min(size, cap - captured)
                and captured + take != min(cap, seen + size) }
        """,
        "an older page cannot repeat an ID on the next page": """
            { [old, cursor, first, next] :
                old <= cursor < first <= next and old >= next }
        """,
        "appending a question cannot leave an earlier question pending": """
            { [pending_bits, after_append] :
                0 <= pending_bits <= 1 and pending_bits mod 2 = 0
                and after_append = 2 * pending_bits + 1 and after_append >= 2 }
        """,
        "answering the last question clears all pending questions": """
            { [pending_bits, after_answer] :
                0 <= pending_bits <= 1 and pending_bits mod 2 = 1
                and after_answer = pending_bits - 1 and after_answer != 0 }
        """,
        "a longer canonical decimal identifier has a higher value": """
            { [shorter, longer, power] :
                0 <= shorter < power <= longer and shorter >= longer }
        """,
        "a differing digit dominates every lower decimal position": """
            { [place, advantage, left_tail, right_tail] :
                place >= 1 and advantage >= place
                and 0 <= left_tail < place and 0 <= right_tail < place
                and advantage + left_tail <= right_tail }
        """,
    }
    ctx = isl.isl_ctx_alloc()
    if not ctx:
        raise MemoryError("Could not create the libisl context")
    try:
        for name, formula in obligations.items():
            cases = isl.isl_set_read_from_str(ctx, formula.encode())
            if not cases:
                raise ValueError(f"Could not parse {name}")
            empty = isl.isl_set_is_empty(cases)
            if empty == 0:
                witness = isl.isl_set_sample_point(cases)  # consumes the set
                if not witness:
                    raise RuntimeError(f"Could not obtain a witness for {name}")
                isl.isl_point_dump(witness)
                isl.isl_point_free(witness)
                raise SystemExit(f"Counterexample to {name}")
            isl.isl_set_free(cases)
            if empty != 1:
                raise RuntimeError(f"Could not decide {name}")
            print(f"Proved: {name}")
    finally:
        isl.isl_ctx_free(ctx)


if __name__ == "__main__":
    main()

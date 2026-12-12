"""Wall coordinates and body measurements are in centimetres, angles in degrees."""

from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Number = Annotated[float, Field(strict=True, allow_inf_nan=False)]
Coordinate = Annotated[Number, Field(ge=-10_000, le=10_000)]
Point = tuple[Coordinate, Coordinate]
Position = tuple[Coordinate, Coordinate, Coordinate]
Share = Annotated[Number, Field(ge=0, le=1)]
Angle = Annotated[Number, Field(ge=0, le=180)]
Version = Annotated[int, Field(strict=True, ge=1, le=1)]
EPS = 1e-6


def _check_depth(position: Position, height: float) -> None:
    if not 0.11 * height - EPS <= position[2] <= 0.24 * height + EPS:
        raise ValueError("Hip depth outside the permitted range")


class _Contract(BaseModel):
    model_config = ConfigDict(extra="forbid")


class _Phases(_Contract):
    load: Position
    touch: Position
    end: Position

    def check_depth(self, height: float) -> None:
        for position in (self.load, self.touch, self.end):
            _check_depth(position, height)


class Move(_Phases):
    limb: Annotated[int, Field(strict=True, ge=0, le=3)]
    target: Point


class Candidate(_Contract):
    start: Position
    contacts: tuple[Point, Point, Point, Point]
    # Playback uses the graph's lowest feasible flexibility for this path.
    mobilityLimit: Number | None = None
    moves: list[Move] = Field(min_length=1, max_length=80)


class SolveRequest(_Contract):
    version: Version
    heightCm: Annotated[Number, Field(ge=140, le=200)]
    ape: Annotated[Number, Field(ge=0.9, le=1.1)]
    mobility: Number
    candidates: list[Candidate] = Field(min_length=1, max_length=3)

    @field_validator("mobility")
    @classmethod
    def valid_mobility(cls, value: float) -> float:
        if value not in (0.8, 1, 1.2):
            raise ValueError("Unknown mobility level")
        return value

    @model_validator(mode="after")
    def valid_depths(self) -> Self:
        for candidate in self.candidates:
            if candidate.mobilityLimit is not None and (
                candidate.mobilityLimit not in (0.8, 1, 1.2) or candidate.mobilityLimit > self.mobility
            ):
                raise ValueError("Invalid candidate mobility")
            _check_depth(candidate.start, self.heightCm)
            for move in candidate.moves:
                move.check_depth(self.heightCm)
        return self


class SolvedMove(_Phases):
    loads: tuple[Share, Share, Share, Share]
    angles: tuple[Angle, Angle, Angle, Angle]


class SolvedCandidate(_Contract):
    cost: Annotated[Number, Field(ge=0)]
    improvement: Share
    moves: list[SolvedMove] = Field(min_length=1, max_length=80)


class SolveResponse(_Contract):
    version: Version
    candidates: list[SolvedCandidate | None] = Field(min_length=1, max_length=3)

    def check_against(self, request: SolveRequest) -> None:
        for candidate, result in zip(request.candidates, self.candidates, strict=True):
            if result is None:
                continue
            for move, solved in zip(candidate.moves, result.moves, strict=True):
                solved.check_depth(request.heightCm)
                if solved.loads[move.limb] > EPS or abs(sum(solved.loads) - 1) > EPS:
                    raise ValueError("Invalid contact loads")

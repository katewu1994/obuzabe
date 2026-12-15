"""Exercise real ONNX inference without external downloads or sample proposals."""
import hashlib
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from . import detector, server
from .benchmark import omit_views, resources, score, score_types, summarize_types
from .shape import CLASSES, classify


@pytest.mark.parametrize('omitted', [('original',), ('bright',), ('crux',), ('freeclimbs',),
                                     ('original', 'bright'), ('crux', 'freeclimbs')])
def test_ablation_skips_inference_and_unused_weights(monkeypatch, omitted):
    calls, loaded = [], []
    empty = np.empty((0, 5))

    def load(path, _):
        loaded.append(path)
        return path

    def boxes(path, _, size, brighten=False):
        if path == detector.FREECLIMBS:
            assert (size, brighten) == (1536, False)
            calls.append('freeclimbs')
        else:
            assert path == detector.HOLDS
            calls.append({(1024, False): 'original', (1536, True): 'bright'}[size, brighten])
        return empty

    def masks(_):
        calls.append('crux')
        return empty, []

    monkeypatch.setattr(detector, 'session', load)
    monkeypatch.setattr(detector, 'detect_boxes', boxes)
    monkeypatch.setattr(detector, 'instances', masks)
    detector.predict(np.zeros((80, 80, 3)), omit_views(omitted))
    assert calls == [v for v in ('original', 'bright', 'crux', 'freeclimbs') if v not in omitted]
    assert loaded.count(detector.HOLDS) == int('original' in calls or 'bright' in calls)
    assert loaded.count(detector.FREECLIMBS) == int('freeclimbs' in calls)


def test_ablation_requires_unique_views_and_counts_shared_weights_once():
    for omitted in (['original', 'original'], detector.PROFILES['full'], ['missing']):
        with pytest.raises(ValueError):
            omit_views(omitted)
    expected = detector.HOLDS.stat().st_size + detector.SHAPE_MODEL.stat().st_size
    assert resources(detector.PROFILES['compact'])['model_bytes'] == expected
    assert resources(('bright',))['model_bytes'] == expected


def test_auto_skips_freeclimbs_even_if_installed(monkeypatch, tmp_path):
    monkeypatch.setattr(detector, 'CRUX', tmp_path / 'crux.onnx')
    monkeypatch.setattr(detector, 'FREECLIMBS', tmp_path / 'freeclimbs.onnx')
    assert detector.resolve_profile('auto') == 'compact'
    detector.CRUX.touch()
    assert detector.resolve_profile('auto') == 'balanced'
    detector.FREECLIMBS.touch()
    assert detector.resolve_profile('auto') == 'balanced'
    assert detector.PROFILES['balanced'] == omit_views(['freeclimbs'])
    assert detector.resolve_profile('full') == 'full'
    with pytest.raises(RuntimeError):
        detector.resolve_profile('without-bright')


@pytest.mark.parametrize('profile', ['compact', 'balanced', 'full'])
def test_real_weights_via_upload(profile, monkeypatch):
    if profile != 'compact' and not detector.CRUX.is_file():
        pytest.skip('Run python -m vision.fetch crux to include segmentation')
    if profile == 'full' and not detector.FREECLIMBS.is_file():
        pytest.skip('Run python -m vision.fetch model to include the full model test')
    monkeypatch.setenv('VISION_PROFILE', profile)
    raw = Path('data/wall/wall.jpg').read_bytes()
    with TestClient(server.app) as client:
        response = client.post('/analyze', files={'file': ('example.jpg', raw, 'image/jpeg')})
    assert response.status_code == 200
    result = response.json()
    assert result['detector'] == profile and result['calibrated'] is False
    assert result['sha256'] == hashlib.sha256(raw).hexdigest()
    holds = result['holds']
    assert len(holds) > 100
    assert len({h['id'] for h in holds}) == len(holds)
    sources = {h['outlineSource'] for h in holds}
    assert ('grabcut' if profile == 'compact' else 'mask-rcnn') in sources
    for hold in holds:
        assert hold['shape'] in (*CLASSES, 'unknown')
        assert 0 <= hold['shapeScore'] <= 1 and 0 < hold['detectionScore'] <= 1
        assert hold['route'] is None and hold['routeHoldId'] is None and not hold['manual']
        assert len(hold['outline']) >= 3
        assert all(0 <= p['x'] <= 986 and 0 <= p['y'] <= 612 for p in hold['outline'])


def test_merge_duplicates_but_keep_nested_holds():
    proposals = np.array([[0, 0, 80, 80, .89], [9, 9, 17, 17, .9], [90, 90, 96, 96, .08]])
    shifted = np.array([[1, 1, 81, 81, .89], [9, 9, 17, 17, .9]])
    result = detector.fuse([proposals, shifted], 10000)
    assert result.shape == (2, 5)
    assert np.allclose(result[0], shifted[1])
    assert np.allclose(result[1], [.5, .5, 80.5, 80.5, .89])
    assert not len(detector.fuse([np.empty((0, 5))], 10000))


def test_low_confidence_abstains_and_inputs_are_rgb():
    class Classifier:
        def run(self, _, inputs):
            assert inputs['crops'].shape == (2, 3, 80, 80)
            assert inputs['crops'][0, :, 0, 0].tolist() == [3, 2, 1]
            return [np.array([[0., 0, 0, 0, 0, 0], [0., 8, 0, 0, 0, 0]])]
    holds = [{'bbox': [0, 0, 10, 10]}, {'bbox': [8, 4, 12, 12]}]
    classify(Classifier(), np.full((12, 12, 3), [1, 2, 3], np.uint8), holds)
    assert [h['shape'] for h in holds] == ['unknown', 'jug']


def test_invalid_weights_fail_visibly_and_busy_requests_are_bounded(monkeypatch, tmp_path):
    monkeypatch.setenv('VISION_PROFILE', 'full')
    path = tmp_path / 'invalid.onnx'
    path.write_bytes(b'invalid')
    with pytest.raises(RuntimeError, match='Invalid model checksum'):
        detector.session(path, detector.HOLDS_SHA256)

    def unavailable(raw, profile):
        raise RuntimeError('Weights unavailable')

    monkeypatch.setattr(server, 'infer', unavailable)
    raw = Path('data/wall/wall.jpg').read_bytes()
    with TestClient(server.app) as client:
        with server._inference:
            response = client.post('/analyze', content=raw, headers={'content-type': 'image/jpeg'})
            assert response.status_code == 429 and response.headers['retry-after'] == '2'
        response = client.post('/analyze', content=raw, headers={'content-type': 'image/jpeg'})
        assert response.status_code == 503 and response.json()['detail'] == 'vision_unavailable'
        assert not server._inference.locked()


def test_benchmark_counts_duplicates_and_measures_polygons_independently():
    triangle = [[0, 0], [30, 0], [0, 30]]
    box = [0, 0, 30, 30]
    opposite = [[30, 30], [0, 30], [30, 0]]
    counts = score([triangle], [box, box], [opposite, opposite])
    assert counts['predicted'] == 2 and counts['box50'] == 1
    assert counts['mask50'] == counts['mask75'] == 0
    assert score([triangle], [box], [triangle])['mask75'] == 1
    truth = [box, [40, 40, 70, 70], [80, 80, 90, 90]]
    types = score_types(truth, [1, 2, 3], truth[:2], [{'shape': 'jug'}, {'shape': 'unknown'}])
    totals = summarize_types([types])
    assert totals['accuracy'] == 1 and totals['coverage'] == .5 and totals['end_to_end_recall'] == .33333
